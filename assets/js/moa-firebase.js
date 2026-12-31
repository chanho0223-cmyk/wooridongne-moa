/*!
 * 우리동네 모아 v5.2 — Firebase 실시간 동기화 헬퍼 (비파괴 · localStorage 우선)
 * ---------------------------------------------------------------------------
 * - 기존 1차 캐시(localStorage 'moa_local_db_v7')는 그대로 두고, 같은 스냅샷을
 *   Firestore 문서 'moa_sync/live_db_v7' 에 { payload, updatedAt, source } 로 동기화한다.
 * - 로컬 쓰기(setItem)는 1.2초 디바운스 후 푸시(900KB 미만일 때만 · Firestore 1MiB 문서 한도 가드).
 * - onSnapshot 으로 다른 폰/PC 의 변경을 실시간 수신 → 더 최신이면 localStorage 갱신 + 'moa:db-synced' 이벤트.
 * - Firestore Database 가 아직 없거나 규칙이 막아도 조용히 상태만 바꾸고(localStorage 동작 100% 유지),
 *   예외·unhandled rejection·콘솔 오류를 남기지 않는다.
 *
 * 연결 순서:
 *   1) Firestore REST 로 문서 1개를 먼저 읽어 본다(GET) — DB 미생성/권한 차단을 즉시·정확히 판별하고
 *      이때 원격 스냅샷을 가져온다(= 페이지 로드 시 원격 fetch).
 *   2) DB 가 살아 있을 때만 Firebase JS SDK(13.5.1, gstatic ES module)를 불러와 onSnapshot 실시간 구독.
 *   3) SDK 스트림이 12초 안에 첫 스냅샷을 주지 못하거나 CDN 을 못 불러오면 6초 간격 REST 폴링으로 자동 대체.
 *   4) 푸시는 SDK setDoc 우선, 10초 내 끝나지 않으면 REST PATCH 로 자동 대체.
 *
 * 상태(window.moaFirebaseSync.status):
 *   'connecting' | 'synced' | 'offline' | 'needs_firestore_setup'
 *
 * 진단:
 *   window.MOA_FIREBASE_CONFIG        — Firebase 웹 앱 설정
 *   window.moaFirebaseSync.status     — 현재 상태 문자열
 *   window.moaFirebaseSync.getStatus()·lastSyncedAt·lastError·docPath·projectId
 *   window.moaFirebaseSync.pullNow()  — 원격 문서 즉시 다시 읽기 (Promise)
 *   window.moaFirebaseSync.pushNow()  — 현재 로컬 스냅샷 즉시 올리기 (강제)
 *   window.moaFirebaseSync.ready      — 첫 연결 결과(connecting 이 아닌 상태)로 풀리는 Promise
 * 이벤트:
 *   window 'moa:db-synced'       detail = { updatedAt, source, page }
 *   window 'moa:firebase-status' detail = { status, error }
 */
(function () {
  'use strict';

  if (window.__moaFirebaseLoaded) return;
  window.__moaFirebaseLoaded = true;

  /* ===================== 1. Firebase 설정 ===================== */
  var firebaseConfig = {
    apiKey: "AIzaSyDCTKpCCkVHbDuVQQKkscItvatSHYkdkP0",
    authDomain: "wooridongne-moa-5000d.firebaseapp.com",
    projectId: "wooridongne-moa-5000d",
    storageBucket: "wooridongne-moa-5000d.firebasestorage.app",
    messagingSenderId: "956147627832",
    appId: "1:956147627832:web:93cd2a8682ae60a934f3cd"
  };
  window.MOA_FIREBASE_CONFIG = firebaseConfig;

  /* ===================== 2. 상수 ===================== */
  var SDK_VERSION = '13.5.1';
  var SDK_BASE = 'https://www.gstatic.com/firebasejs/' + SDK_VERSION + '/';
  var REST_BASE = 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(firebaseConfig.projectId) +
    '/databases/(default)/documents/' + 'moa_sync/live_db_v7';
  var DB_KEY = 'moa_local_db_v7';                 // v5.1 1차 캐시 (그대로 유지 · moa_test_* 는 절대 건드리지 않음)
  var META_KEY = 'moa_fb_sync_v1';                // 마지막 로컬 변경 시각(updatedAt) · 마지막 푸시 시각(pushedAt)
  var BACKUP_KEY = 'moa_fb_pre_sync_backup_v1';   // 원격으로 덮어쓰기 직전 로컬 스냅샷 1개 보관
  var DOC_COLLECTION = 'moa_sync';
  var DOC_ID = 'live_db_v7';
  var MAX_PAYLOAD_BYTES = 900 * 1024;             // Firestore 문서 1MiB 한도 가드
  var PUSH_DEBOUNCE_MS = 1200;
  var SDK_PUSH_TIMEOUT_MS = 10000;                // SDK setDoc 이 이 시간 내 안 끝나면 REST PATCH 대체
  var SDK_SNAPSHOT_TIMEOUT_MS = 12000;            // SDK onSnapshot 첫 스냅샷 대기 한도 → 넘으면 REST 폴링
  var POLL_INTERVAL_MS = 6000;
  // 이 배열 중 하나라도 데이터가 있으면 "사용자 데이터가 있는 DB" 로 본다.
  // (v5.0 정식 빈 시드에는 master_catalog·ai_food_photos 만 들어 있어 사용자 데이터로 치지 않는다)
  var CORE_TABLES = ['stores', 'products', 'members', 'orders', 'sellers', 'riders', 'jobs',
    'job_applications', 'flyers', 'notices', 'coupons', 'point_ledger', 'delivery_recipients',
    'helper_profiles', 'errand_wallets', 'errand_wallet_ledger', 'revenue_ledger',
    'subscription_payment_logs', 'settlement_actions', 'worker_payouts', 'pos_import_logs'];

  var pageName = (function () {
    try { return String(location.pathname || '').replace(/^\/+/, '') || 'index.html'; }
    catch (e) { return 'unknown'; }
  })();

  /* ===================== 3. 상태 ===================== */
  var status = 'connecting';
  var lastError = '';
  var lastSyncedAt = 0;
  var sdk = null;            // { app, db, docRef, setDoc, onSnapshot }
  var sdkPromise = null;
  var unsubSnapshot = null;
  var sdkLive = false;       // onSnapshot 이 서버 스냅샷을 준 적이 있는가
  var pollTimer = null;
  var watchdogTimer = null;
  var probing = false;
  var lastProbeAt = 0;
  var pushTimer = null;
  var pushInFlight = false;
  var pushAgain = false;
  var applyingRemote = false;
  var bootSettled = false;   // 첫 원격 확인(probe) 전까지는 앱 초기화 저장을 '로컬 변경' 으로 치지 않는다
  var bootRaw = null;

  var settleResolve = null;
  var settled = false;
  var readyPromise = new Promise(function (resolve) { settleResolve = resolve; });

  /* ===================== 4. 유틸 ===================== */
  function readRaw() {
    try { return localStorage.getItem(DB_KEY); } catch (e) { return null; }
  }
  function readMeta() {
    try {
      var m = JSON.parse(localStorage.getItem(META_KEY) || 'null');
      return (m && typeof m === 'object' && !Array.isArray(m)) ? m : {};
    } catch (e) { return {}; }
  }
  function writeMeta(m) {
    try { localStorage.setItem(META_KEY, JSON.stringify(m)); } catch (e) { /* quota 등 무시 */ }
  }
  function localTs() { return +readMeta().updatedAt || 0; }
  function pushedTs() { return +readMeta().pushedAt || 0; }

  function isValidPayload(raw) {
    if (typeof raw !== 'string' || raw.length < 2) return false;
    try {
      var o = JSON.parse(raw);
      return !!o && typeof o === 'object' && !Array.isArray(o);
    } catch (e) { return false; }
  }

  function hasUserDataRaw(raw) {
    if (!raw) return false;
    try {
      var o = JSON.parse(raw);
      if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
      for (var i = 0; i < CORE_TABLES.length; i++) {
        var v = o[CORE_TABLES[i]];
        if (Array.isArray(v) && v.length > 0) return true;
        if (v && !Array.isArray(v) && typeof v === 'object' && Object.keys(v).length > 0) return true;
      }
      return false;
    } catch (e) { return false; }
  }

  function byteLength(s) {
    try {
      if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).length;
    } catch (e) { /* ignore */ }
    return s.length * 3;
  }

  // 가벼운 FNV-1a 해시 — "같은 내용 다시 쓰기" 를 걸러 불필요한 푸시(쓰기 요금)를 막는다.
  function hashStr(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(36) + ':' + s.length;
  }

  function setStatus(next, err) {
    if (err !== undefined) lastError = err ? String(err).slice(0, 300) : '';
    if (status === next) return;
    status = next;
    try {
      console.info('[moa-firebase] ' + status + ' · project=' + firebaseConfig.projectId +
        ' · doc=' + DOC_COLLECTION + '/' + DOC_ID + ' · page=' + pageName + (lastError ? ' · ' + lastError : ''));
    } catch (e) { /* ignore */ }
    try {
      window.dispatchEvent(new CustomEvent('moa:firebase-status', { detail: { status: status, error: lastError } }));
    } catch (e) { /* ignore */ }
    if (!settled && status !== 'connecting') {
      settled = true;
      try { settleResolve(status); } catch (e) { /* ignore */ }
    }
  }

  function markSynced() {
    lastSyncedAt = Date.now();
    setStatus('synced');
  }

  // SDK 오류 코드 → 상태
  function classifySdkError(e) {
    var code = String((e && (e.code || e.name)) || '');
    var msg = String((e && e.message) || e || '');
    var detail = ((code ? code + ' · ' : '') + msg).slice(0, 300);
    var low = (code + ' ' + msg).toLowerCase();
    if (/unavailable|deadline-exceeded|cancelled|aborted|internal|network|offline|failed to fetch|timeout|timed out/.test(low)) return { status: 'offline', detail: detail };
    return { status: 'needs_firestore_setup', detail: detail };
  }
  function handleSdkError(e) {
    var c = classifySdkError(e);
    setStatus(c.status, c.detail);
    return c;
  }

  /* ===================== 5. REST (판별·초기 fetch·대체 경로) ===================== */
  function restUrl() {
    return REST_BASE + '?key=' + encodeURIComponent(firebaseConfig.apiKey);
  }

  function parseRestDoc(json) {
    var f = (json && json.fields) || null;
    if (!f || !f.payload || typeof f.payload.stringValue !== 'string') return null;
    var u = f.updatedAt || {};
    var ts = 0;
    if (u.integerValue != null) ts = +u.integerValue;
    else if (u.doubleValue != null) ts = +u.doubleValue;
    else if (u.stringValue != null) ts = +u.stringValue;
    return {
      payload: f.payload.stringValue,
      updatedAt: ts || 0,
      source: (f.source && f.source.stringValue) || ''
    };
  }

  // 결과: { mode: 'ok', doc: {payload, updatedAt, source} | null } | { mode: 'setup', detail } | { mode: 'offline', detail }
  function restPull() {
    if (typeof fetch !== 'function') return Promise.resolve({ mode: 'offline', detail: 'fetch unavailable' });
    var req;
    try { req = fetch(restUrl(), { method: 'GET', cache: 'no-store' }); }
    catch (e) { return Promise.resolve({ mode: 'offline', detail: 'fetch error · ' + String((e && e.message) || e).slice(0, 150) }); }
    return req.then(function (res) {
      return res.text().then(function (txt) {
        var json = null;
        try { json = txt ? JSON.parse(txt) : null; } catch (e) { json = null; }
        if (res.status === 200) return { mode: 'ok', doc: parseRestDoc(json) };
        var err = (json && json.error) || {};
        var st = String(err.status || '');
        var msg = String(err.message || ('HTTP ' + res.status));
        if (res.status === 404 && /document\s+".*"\s+not found/i.test(msg)) {
          // 문서만 아직 없음 = DB 는 살아 있음 (첫 시드 전)
          return { mode: 'ok', doc: null };
        }
        var detail = ('HTTP ' + res.status + (st ? ' · ' + st : '') + ' · ' + msg).slice(0, 300);
        if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404) return { mode: 'setup', detail: detail };
        return { mode: 'offline', detail: detail };
      });
    }).catch(function (e) {
      return { mode: 'offline', detail: 'network · ' + String((e && e.message) || e).slice(0, 200) };
    });
  }

  // 결과: { ok: true } | { ok: false, setup: bool, detail }
  function restPush(raw, ts) {
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false, setup: false, detail: 'fetch unavailable' });
    var body;
    try {
      body = JSON.stringify({
        fields: {
          payload: { stringValue: raw },
          updatedAt: { integerValue: String(ts) },
          source: { stringValue: pageName }
        }
      });
    } catch (e) { return Promise.resolve({ ok: false, setup: false, detail: 'serialize failed' }); }
    var req;
    try { req = fetch(restUrl(), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: body }); }
    catch (e) { return Promise.resolve({ ok: false, setup: false, detail: 'fetch error · ' + String((e && e.message) || e).slice(0, 150) }); }
    return req.then(function (res) {
      if (res.ok) return { ok: true };
      return res.text().then(function (txt) {
        var detail = ('HTTP ' + res.status + ' · ' + txt).slice(0, 300);
        return { ok: false, setup: (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404), detail: detail };
      });
    }).catch(function (e) {
      return { ok: false, setup: false, detail: 'network · ' + String((e && e.message) || e).slice(0, 200) };
    });
  }

  /* ===================== 6. 원격 적용 / 로컬 푸시 ===================== */
  function applyRemote(raw, rTs, source) {
    var oldRaw = readRaw();
    applyingRemote = true;
    var ok = false;
    try {
      localStorage.setItem(DB_KEY, raw);   // 안쪽 setItem 래퍼는 applyingRemote 로 에코 푸시를 건너뛴다
      ok = true;
    } catch (e) {
      lastError = 'local_write_failed · ' + String((e && e.message) || e).slice(0, 200);
    }
    applyingRemote = false;
    if (!ok) { setStatus('needs_firestore_setup', lastError); return false; }

    if (oldRaw && oldRaw !== raw) {
      try { localStorage.setItem(BACKUP_KEY, oldRaw.length > MAX_PAYLOAD_BYTES ? oldRaw.slice(0, MAX_PAYLOAD_BYTES) : oldRaw); } catch (e) { /* quota 초과 시 백업 생략 */ }
    }
    var m = readMeta();
    m.updatedAt = rTs;
    m.pushedAt = rTs;
    m.source = source || '';
    m.payloadHash = hashStr(raw);
    writeMeta(m);
    lastSyncedAt = Date.now();
    try {
      window.dispatchEvent(new CustomEvent('moa:db-synced', { detail: { updatedAt: rTs, source: source || '', page: pageName } }));
    } catch (e) { /* ignore */ }
    return true;
  }

  // force=true: 메타 시각과 무관하게 지금 시각으로 강제 푸시 (문서 없음 = 첫 시드 / 수동 pushNow)
  function pushLocalNow(force) {
    if (pushInFlight) { pushAgain = true; return; }
    var raw = readRaw();
    if (!raw || !isValidPayload(raw)) { markSynced(); return; }
    var bytes = byteLength(raw);
    if (bytes >= MAX_PAYLOAD_BYTES) {
      // 900KB 이상 = Firestore 1MiB 문서 한도 위험 → 올리지 않고 상태로 알린다(로컬 저장은 그대로).
      setStatus('offline', 'payload_too_large · ' + bytes + ' bytes (한도 ' + MAX_PAYLOAD_BYTES + ')');
      return;
    }
    var m = readMeta();
    var mTs = +m.updatedAt || 0;
    var pTs = +m.pushedAt || 0;
    if (!force && mTs <= pTs) { if (status !== 'synced') markSynced(); return; }
    var ts = mTs;
    if (force || ts <= pTs) ts = Math.max(Date.now(), pTs + 1);
    var hash = hashStr(raw);
    m.updatedAt = ts;
    m.source = pageName;
    writeMeta(m);

    pushInFlight = true;
    var done = false;
    var fallbackTimer = null;

    function finishOk() {
      if (done) return; done = true;
      if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
      pushInFlight = false;
      var cur = readMeta();
      cur.pushedAt = Math.max(+cur.pushedAt || 0, ts);
      if ((+cur.updatedAt || 0) <= ts) cur.payloadHash = hash;   // 아직 이 내용이 최신 로컬이면 "동기화된 해시" 로 기록
      writeMeta(cur);
      lastSyncedAt = Date.now();
      setStatus('synced');
      if (pushAgain) { pushAgain = false; pushLocalNow(); }
    }
    function finishFail(setup, detail) {
      if (done) return; done = true;
      if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
      pushInFlight = false; pushAgain = false;
      setStatus(setup ? 'needs_firestore_setup' : 'offline', detail);
    }

    if (sdk) {
      fallbackTimer = setTimeout(function () {
        fallbackTimer = null;
        if (done) return;
        restPush(raw, ts).then(function (r) { if (r.ok) finishOk(); });
      }, SDK_PUSH_TIMEOUT_MS);
      try {
        Promise.resolve(sdk.setDoc(sdk.docRef, { payload: raw, updatedAt: ts, source: pageName }))
          .then(function () { finishOk(); })
          .catch(function (e) { var c = classifySdkError(e); finishFail(c.status !== 'offline', c.detail); });
      } catch (e) {
        var c = classifySdkError(e); finishFail(c.status !== 'offline', c.detail);
      }
    } else {
      restPush(raw, ts).then(function (r) {
        if (r.ok) finishOk();
        else finishFail(!!r.setup, r.detail);
      });
    }
  }

  function schedulePush() {
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(function () { pushTimer = null; pushLocalNow(); }, PUSH_DEBOUNCE_MS);
  }

  // 로컬 쓰기 감지 — 내용이 마지막으로 동기화된 스냅샷과 같으면(에코·재저장) 건너뛴다.
  function onLocalWrite(value) {
    try {
      var raw = String(value == null ? '' : value);
      if (!bootSettled) { bootRaw = raw; return; }   // 부팅 중 쓰기(앱 초기화 save 등)는 첫 원격 확인 뒤에 판단
      var m = readMeta();
      if (m.payloadHash && m.payloadHash === hashStr(raw)) return;
      var ts = Date.now();
      if (ts <= (+m.updatedAt || 0)) ts = (+m.updatedAt || 0) + 1;
      m.updatedAt = ts;
      m.source = pageName;
      writeMeta(m);
      schedulePush();
    } catch (e) { /* ignore */ }
  }

  function handleRemoteDoc(data) {
    var raw = (data && typeof data.payload === 'string') ? data.payload : '';
    var rTs = data ? (+data.updatedAt || 0) : 0;
    var curRaw = readRaw();
    var lTs = localTs();
    var pTs = pushedTs();

    if (data && !isValidPayload(raw)) { markSynced(); return; }   // 깨진 원격 값은 무시

    if (!data) {
      // 원격 문서 없음 → 이 폰의 로컬 스냅샷을 첫 시드로 올린다.
      if (curRaw && isValidPayload(curRaw)) pushLocalNow(true);
      else markSynced();
      return;
    }
    if (rTs > lTs) {
      // 안전장치: 로컬엔 사용자 데이터가 있는데 원격이 '빈 정식 시드' 뿐이면 덮어쓰지 않고 로컬을 올린다.
      if (hasUserDataRaw(curRaw) && !hasUserDataRaw(raw)) { pushLocalNow(true); return; }
      if (applyRemote(raw, rTs, data.source)) markSynced();   // 실패 시 상태는 applyRemote 안에서 설정
      return;
    }
    if (lTs > rTs) {
      if (lTs > pTs) requestPush(); else markSynced();
      return;
    }
    // 같은 시각 = 방금 내가 올린 에코 등 → 아무것도 안 함
    if (lTs > pTs) requestPush(); else markSynced();
  }

  // 원격 스냅샷을 받았을 때 “로컬이 더 최신” 이면 푸시 — 단, 디바운스 대기 중이면 그 타이머에 맡긴다.
  function requestPush() {
    if (pushTimer) return;
    pushLocalNow();
  }

  /* ===================== 7. localStorage.setItem 래퍼 (DB_KEY 하나만) ===================== */
  (function installSetItemHook() {
    try {
      var proto = window.Storage && window.Storage.prototype;
      if (!proto || proto.__moaFbHooked) return;
      var origSetItem = proto.setItem;
      proto.setItem = function (key, value) {
        var r = origSetItem.apply(this, arguments);
        try {
          if (this === window.localStorage && key === DB_KEY && !applyingRemote) onLocalWrite(value);
        } catch (e) { /* 헬퍼 때문에 앱 동작이 막히면 안 된다 */ }
        return r;
      };
      proto.__moaFbHooked = true;
    } catch (e) { /* ignore */ }
  })();

  /* ===================== 8. SDK(실시간 구독) + 폴링 대체 ===================== */
  function ensureSdk() {
    if (sdkPromise) return sdkPromise;
    sdkPromise = Promise.all([
      import(SDK_BASE + 'firebase-app.js'),
      import(SDK_BASE + 'firebase-firestore.js')
    ]).then(function (mods) {
      var appMod = mods[0], fsMod = mods[1];
      var app;
      try { app = (appMod.getApps && appMod.getApps().length) ? appMod.getApp() : appMod.initializeApp(firebaseConfig); }
      catch (e) { app = appMod.initializeApp(firebaseConfig); }
      var db = fsMod.getFirestore(app);
      sdk = {
        app: app,
        db: db,
        docRef: fsMod.doc(db, DOC_COLLECTION, DOC_ID),
        setDoc: fsMod.setDoc,
        onSnapshot: fsMod.onSnapshot
      };
      return true;
    }).catch(function () {
      sdkPromise = null;      // CDN 차단 등 → REST 모드로 계속 (다음 기회에 다시 시도)
      return false;
    });
    return sdkPromise;
  }

  function startPolling() {
    if (pollTimer || sdkLive) return;
    pollTimer = setInterval(function () {
      try {
        if (document.visibilityState === 'hidden') return;
        restPull().then(function (r) {
          if (r.mode === 'ok') handleRemoteDoc(r.doc);
          else if (r.mode === 'setup') setStatus('needs_firestore_setup', r.detail);
          else setStatus('offline', r.detail);
        });
      } catch (e) { /* ignore */ }
    }, POLL_INTERVAL_MS);
  }
  function stopPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  function subscribe() {
    if (!sdk || unsubSnapshot) return;
    try {
      var unsub = sdk.onSnapshot(sdk.docRef, function (snap) {
        try {
          var fromCache = !!(snap && snap.metadata && snap.metadata.fromCache);
          if (fromCache && !snap.exists()) return;   // 오프라인 캐시의 빈 스냅샷은 "문서 없음" 이 아니다
          if (!fromCache) { sdkLive = true; stopPolling(); }
          handleRemoteDoc(snap.exists() ? snap.data() : null);
        } catch (e) { /* ignore */ }
      }, function (e) {
        handleSdkError(e);
        startPolling();       // SDK 스트림 실패 → REST 폴링으로 대체
      });
      if (typeof unsub === 'function') unsubSnapshot = unsub;
    } catch (e) {
      handleSdkError(e);
      startPolling();
    }
  }

  function startWatchdog() {
    if (watchdogTimer || sdkLive) return;
    watchdogTimer = setTimeout(function () {
      watchdogTimer = null;
      if (!sdkLive) startPolling();   // 12초 안에 SDK 스냅샷이 없으면 REST 폴링 대체
    }, SDK_SNAPSHOT_TIMEOUT_MS);
  }

  function flushPendingPush() {
    var m = readMeta();
    if ((+m.updatedAt || 0) > (+m.pushedAt || 0)) pushLocalNow();
  }

  // 부팅 중(원격 확인 전) 앱이 초기화하며 저장한 로컬 값이 원격으로 덮이지 않았다면,
  // 그 내용이 진짜 로컬 변경이므로 이제 푸시 대상으로 등록한다.
  function finishBoot() {
    if (bootSettled) return;
    bootSettled = true;
    var held = bootRaw;
    bootRaw = null;
    if (held == null) return;
    if (readRaw() !== held) return;                 // 원격 적용으로 대체됨 → 원격 우선
    var m = readMeta();
    if (m.payloadHash && m.payloadHash === hashStr(held)) return;   // 이미 원격과 같은 내용
    if ((+m.updatedAt || 0) > (+m.pushedAt || 0)) return;           // handleRemoteDoc 이 이미 푸시 예약/실행
    m.updatedAt = Math.max(Date.now(), (+m.pushedAt || 0) + 1);
    m.source = pageName;
    writeMeta(m);
    schedulePush();
  }

  function onProbeOk(probeDoc) {
    ensureSdk().then(function (ready) {
      if (ready) { subscribe(); startWatchdog(); }
      else startPolling();
      handleRemoteDoc(probeDoc);
      flushPendingPush();
      finishBoot();
    });
  }

  function probeAndStart() {
    if (probing) return;
    probing = true;
    lastProbeAt = Date.now();
    restPull().then(function (r) {
      probing = false;
      if (r.mode === 'setup') { bootSettled = true; bootRaw = null; setStatus('needs_firestore_setup', r.detail); return; }
      if (r.mode === 'offline') { bootSettled = true; bootRaw = null; setStatus('offline', r.detail); return; }
      onProbeOk(r.doc);
    });
  }

  /* ===================== 9. 온라인/오프라인·탭 복귀 ===================== */
  try {
    window.addEventListener('offline', function () {
      if (status === 'synced' || status === 'connecting') setStatus('offline', 'browser offline');
    });
    window.addEventListener('online', function () {
      if (status === 'offline' || status === 'needs_firestore_setup') { setStatus('connecting'); probeAndStart(); }
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && status !== 'synced' && status !== 'connecting' && (Date.now() - lastProbeAt) > 30000) {
        setStatus('connecting');
        probeAndStart();
      }
    });
  } catch (e) { /* ignore */ }

  /* ===================== 10. 공개 API ===================== */
  var api = {
    version: '5.2',
    projectId: firebaseConfig.projectId,
    docPath: DOC_COLLECTION + '/' + DOC_ID,
    dbKey: DB_KEY,
    sdkVersion: SDK_VERSION,
    maxPayloadBytes: MAX_PAYLOAD_BYTES,
    getStatus: function () { return status; },
    isReady: function () { return !!sdk; },
    pullNow: function () {
      return restPull().then(function (r) {
        if (r.mode === 'setup') { bootSettled = true; bootRaw = null; setStatus('needs_firestore_setup', r.detail); return status; }
        if (r.mode === 'offline') { bootSettled = true; bootRaw = null; setStatus('offline', r.detail); return status; }
        return ensureSdk().then(function (ready) {
          if (ready) subscribe();
          handleRemoteDoc(r.doc);
          flushPendingPush();
          finishBoot();
          return status;
        });
      });
    },
    pushNow: function () { pushLocalNow(true); }
  };
  Object.defineProperty(api, 'status', { get: function () { return status; }, enumerable: true });
  Object.defineProperty(api, 'lastSyncedAt', { get: function () { return lastSyncedAt; }, enumerable: true });
  Object.defineProperty(api, 'lastError', { get: function () { return lastError; }, enumerable: true });
  Object.defineProperty(api, 'ready', { get: function () { return readyPromise; }, enumerable: true });

  window.moaFirebaseSync = api;
  window.moaFirebaseSyncStatus = function () { return status; };

  /* ===================== 11. 시작 ===================== */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setStatus('connecting'); probeAndStart(); }, { once: true });
  } else {
    probeAndStart();
  }
})();
