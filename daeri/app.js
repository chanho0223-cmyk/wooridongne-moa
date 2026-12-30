/* 바로안심 대리 (BARO ANSIM) — 소비자 앱 로직 */
(function () {
  'use strict';
  var B = window.BaroAnsim;
  function $(id) { return document.getElementById(id); }

  /* 도착지 주소에서 시·군 이름을 찾아 대략 좌표(시청 기준)로 거리 추정 (Nominatim 결과가 없을 때 fallback) */
  var REGION_COORDS = [
    ['서울', 37.5665, 126.9780], ['부산', 35.1796, 129.0756], ['대구', 35.8714, 128.6014], ['인천', 37.4563, 126.7052],
    ['광주', 35.1595, 126.8526], ['대전', 36.3504, 127.3845], ['울산', 35.5384, 129.3114], ['세종', 36.4875, 127.2822],
    ['수원', 37.2636, 127.0286], ['안산', 37.3160, 126.8309], ['성남', 37.4200, 127.1265], ['고양', 37.6584, 126.8320],
    ['용인', 37.2411, 127.1776], ['부천', 37.5034, 126.7660], ['안양', 37.3943, 126.9568], ['화성', 37.1995, 126.8312],
    ['평택', 36.9921, 127.1129], ['시흥', 37.3800, 126.8029], ['광명', 37.4786, 126.8644], ['군포', 37.3617, 126.9352],
    ['의왕', 37.3449, 126.9683], ['오산', 37.1498, 127.0772], ['파주', 37.7600, 126.7800], ['김포', 37.6153, 126.7156],
    ['하남', 37.5393, 127.2148], ['남양주', 37.6360, 127.2165], ['청주', 36.6424, 127.4890], ['천안', 36.8151, 127.1139],
    ['전주', 35.8242, 127.1480], ['창원', 35.2281, 128.6811], ['포항', 36.0190, 129.3435], ['강릉', 37.7519, 128.8761],
    ['춘천', 37.8813, 127.7300], ['원주', 37.3422, 127.9202], ['제주', 33.4996, 126.5312], ['아산', 36.7898, 127.0018],
    ['구미', 36.1195, 128.3446], ['진주', 35.1800, 128.1076], ['여수', 34.7604, 127.6621], ['목포', 34.8118, 126.3922],
    ['수원시', 37.2636, 127.0286], ['안산시', 37.3160, 126.8309]
  ];
  function guessCoordsFromAddress(addr) {
    addr = String(addr || '');
    var best = null;
    REGION_COORDS.forEach(function (r) {
      if (addr.indexOf(r[0]) >= 0 && (!best || r[0].length > best[0].length)) best = r;
    });
    return best ? { lat: best[1], lng: best[2], name: best[0] } : null;
  }

  var state = {
    user: null,
    tab: 'call',
    draft: null,
    openCallId: null,
    pickupStatus: { cls: '', text: '' },
    destStatus: { cls: '', text: '' },
    locateBusy: false,
    geocodeTimer: null,
    geocodeBusy: false,
    raisePendingAdd: 0,
    raiseFinal: null,
    raiseMode: 'add',
    raiseCustomVal: '',
    showPayload: false,
    callSheetSig: '',
    activeCardSig: '',
    cfgSig: '',
    notifCallId: null,
    confirmCb: null,
    favEditingId: null,
    homeFrom: 'dest',
    booted: false
  };

  /* ============================ 유틸 ============================ */
  function toast(msg, ms) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove('show'); }, ms || 2800);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return fallbackCopy(text); });
    }
    return Promise.resolve(fallbackCopy(text));
  }
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', '');
    ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function fetchWithTimeout(url, ms) {
    try {
      var ac = new AbortController();
      var timer = setTimeout(function () { ac.abort(); }, ms || 6000);
      return fetch(url, { signal: ac.signal, headers: { 'Accept': 'application/json' } }).then(function (r) {
        clearTimeout(timer); return r;
      }, function (e) { clearTimeout(timer); throw e; });
    } catch (e) { return Promise.reject(e); }
  }

  function openConfirm(opts) {
    state.confirmCb = opts.onOk || null;
    $('dlgTitle').textContent = opts.title || '';
    $('dlgBody').innerHTML = opts.html || '';
    $('dlgOk').textContent = opts.okText || '확인';
    $('dlgCancel').textContent = opts.cancelText || '취소';
    $('dlgCancel').hidden = !!opts.hideCancel;
    $('dlgOk').className = 'btn ' + (opts.danger ? 'danger' : 'primary');
    $('dialogModal').hidden = false;
  }
  function closeConfirm() { $('dialogModal').hidden = true; state.confirmCb = null; }

  /* ============================ 초안(draft) ============================ */
  function blankDraft() {
    return {
      pickup: { address: '', detail: '', lat: null, lng: null },
      vias: [],
      dest: { address: '', lat: null, lng: null, queriedAddress: '' },
      gear: '자동', carType: '승용', memo: '',
      channel: 'both', bothChoice: 'high',
      fare: 0, fareSource: 'auto',
      pointsUsed: 0,
      autoLocated: false
    };
  }
  function draftKey() { return 'baro_ansim_draft_' + (state.user ? state.user.phone : 'none'); }
  function loadDraft() {
    var d = B.readJSON(draftKey(), null) || {};
    var base = blankDraft();
    var out = Object.assign(base, d);
    out.pickup = Object.assign(blankDraft().pickup, d.pickup || {});
    out.dest = Object.assign(blankDraft().dest, d.dest || {});
    out.vias = Array.isArray(d.vias) ? d.vias.map(function (v) { return { address: (v && v.address) || '', lat: null, lng: null }; }) : [];
    out.pointsUsed = Math.max(0, Number(out.pointsUsed) || 0);
    out.fare = Math.max(0, Number(out.fare) || 0);
    state.draft = out;
  }
  function saveDraft() { try { B.writeJSON(draftKey(), state.draft); } catch (e) {} }

  /* ============================ 세션 / 진입 ============================ */
  function findUserByPhone(users, phone) {
    var key = B.canonicalPhone(phone);
    if (users[key]) return users[key];
    // 혹시 형식이 다른 키가 있으면 정규화 비교
    var found = null;
    Object.keys(users).forEach(function (k) {
      if (!found && B.onlyDigits(k) === B.onlyDigits(key)) found = users[k];
    });
    return found;
  }

  /* ============================ 우리동네 모아 SSO (같은 origin localStorage 공유) ============================
     - 모아 소비자 로그인: localStorage 'moa_member_id'(회원 id) + 'moa_local_db_v7'.members[]
     - 대리 세션이 없고, 대리에서 방금 직접 로그아웃(sessionStorage.baro_ansim_manual_logout)한 상태가 아니면
       모아 회원의 이름·전화번호를 정규화해 baro_ansim_users 에 없을 때만 자동 등록(source:'moa', 비밀번호 없는 SSO)하고
       baro_ansim_session 을 자동 발급해 로그인 화면을 건너뛰고 곧바로 호출 화면으로 들어간다.
     - 모아에서 로그아웃(moa_member_id 없음) 상태면 자동 로그인하지 않고 일반 로그인 화면(+ 설치 배너)을 보여준다.
     - 기존 baro_ansim 자체 로그인·회원가입·데모 체험·포인트 로직은 그대로 둔다. */
  var MOA_MEMBER_KEY = 'moa_member_id';
  var MOA_DB_KEY = 'moa_local_db_v7';
  var MANUAL_LOGOUT_KEY = 'baro_ansim_manual_logout';

  function isMoaManualLogout() { try { return sessionStorage.getItem(MANUAL_LOGOUT_KEY) === '1'; } catch (e) { return false; } }
  function setMoaManualLogout(on) {
    try { if (on) sessionStorage.setItem(MANUAL_LOGOUT_KEY, '1'); else sessionStorage.removeItem(MANUAL_LOGOUT_KEY); } catch (e) {}
  }

  function readMoaSessionMember() {
    try {
      var id = localStorage.getItem(MOA_MEMBER_KEY);
      if (!id) return null;
      var db = null;
      try { db = JSON.parse(localStorage.getItem(MOA_DB_KEY) || 'null'); } catch (e1) { db = null; }
      var list = db && Array.isArray(db.members) ? db.members : [];
      var m = null;
      for (var i = 0; i < list.length; i++) { if (list[i] && String(list[i].id) === String(id)) { m = list[i]; break; } }
      if (!m) return null;
      var name = String(m.name == null ? '' : m.name).replace(/\s+/g, ' ').trim();
      var phone = B.canonicalPhone(m.phone);
      if (!validatePhone(phone)) return null;
      if (!name) name = '모아 회원';
      return { id: String(m.id), name: name, phone: phone, memberCode: m.member_code || '' };
    } catch (e) { return null; }
  }

  function tryMoaAutoLogin() {
    if (isMoaManualLogout()) return false;
    var mm = readMoaSessionMember();
    if (!mm) return false;
    var users = B.loadUsers();
    var user = findUserByPhone(users, mm.phone);
    var now = new Date().toISOString();
    if (!user) {
      /* 모아 연동 자동 등록 — 비밀번호 없는 SSO 계정 */
      user = {
        phone: mm.phone, name: mm.name, pin: null, demo: false,
        source: 'moa', moaMemberId: mm.id,
        points: 0, totalEarned: 0, totalUsed: 0, totalCalls: 0,
        home: { address: '', detail: '', lat: null, lng: null },
        favorites: [], ledger: [],
        agreed: { terms: true, privacy: true, location: true, age19: true, at: now, version: '2026-12-30', via: 'moa' },
        createdAt: now
      };
      users[user.phone] = user;
      B.saveUsers(users);
    } else if (!user.moaMemberId) {
      user.moaMemberId = mm.id;
      users[user.phone] = user;
      B.saveUsers(users);
    }
    B.setSession({ phone: user.phone, autoLogin: false, at: now, via: 'moa', moaMemberId: mm.id });
    enterApp(user);
    return true;
  }

  function restoreSession() {
    var s = B.getSession();
    if (!s || !s.phone) return false;
    var users = B.loadUsers();
    var u = findUserByPhone(users, s.phone);
    if (!u) { B.clearSession(); return false; }
    enterApp(u);
    return true;
  }

  function enterApp(user) {
    state.user = user;
    loadDraft();
    $('loginView').hidden = true;
    $('appView').hidden = false;
    state.tab = 'call';
    markAllNotificationsSeen();
    renderAll();
    switchTab('call');
    if (!state.draft.pickup.address && !state.draft.autoLocated) {
      setTimeout(function () { locatePickup(true); }, 350);
    }
    if (!state.booted) { state.booted = true; startPolling(); }
  }

  function showLogin() {
    state.user = null;
    state.openCallId = null;
    $('appView').hidden = true;
    $('loginView').hidden = false;
    $('loginPin').value = '';
    $('callSheet').hidden = true;
    $('dialogModal').hidden = true;
    if ($('installSheet')) $('installSheet').hidden = true;
    if (typeof switchAuthTab === 'function') switchAuthTab('login');
    renderInstallBanner();
    window.scrollTo(0, 0);
  }

  function refreshUser(mutator) {
    var users = B.loadUsers();
    var u = findUserByPhone(users, state.user.phone);
    if (!u) return null;
    mutator(u, users);
    B.saveUsers(users);
    state.user = u;
    return u;
  }

  /* ============================ 로그인 / 회원가입 ============================ */
  function bindLogin() {
    function phoneInput(el) {
      el.addEventListener('input', function () {
        var v = B.formatPhone(el.value);
        el.value = v;
      });
    }
    phoneInput($('loginPhone'));
    phoneInput($('signupPhone'));
    ['loginPin', 'signupPin', 'signupPin2'].forEach(function (id) {
      $(id).addEventListener('input', function () { this.value = B.onlyDigits(this.value).slice(0, 6); });
    });

    $('tabLogin').addEventListener('click', function () { switchAuthTab('login'); });
    $('tabSignup').addEventListener('click', function () { switchAuthTab('signup'); });

    $('btnLogin').addEventListener('click', doLogin);
    $('loginPin').addEventListener('keydown', function (e) { if (e.key === 'Enter') doLogin(); });
    $('btnSignup').addEventListener('click', doSignup);
    $('btnDemo').addEventListener('click', doDemo);
  }

  function switchAuthTab(which) {
    var isLogin = which === 'login';
    $('tabLogin').classList.toggle('active', isLogin);
    $('tabSignup').classList.toggle('active', !isLogin);
    $('loginForm').hidden = !isLogin;
    $('signupForm').hidden = isLogin;
    $('loginError').hidden = true;
    $('signupError').hidden = true;
  }

  function showFormError(id, msg) {
    var el = $(id);
    el.textContent = msg;
    el.hidden = false;
  }

  function validatePhone(phone) {
    var d = B.onlyDigits(phone);
    return d.length === 10 || d.length === 11;
  }

  function doLogin() {
    $('loginError').hidden = true;
    var phone = B.canonicalPhone($('loginPhone').value);
    var pin = $('loginPin').value;
    if (!phone || !validatePhone(phone)) return showFormError('loginError', '휴대폰 번호를 정확히 입력해 주세요. (예: 010-1234-5678)');
    if (!/^\d{4,6}$/.test(pin)) return showFormError('loginError', '간편 비밀번호는 숫자 4~6자리입니다.');
    var users = B.loadUsers();
    var user = findUserByPhone(users, phone);
    if (!user) return showFormError('loginError', '가입된 회원이 없습니다. 위 [회원가입]을 눌러 먼저 가입해 주세요.');
    if (String(user.pin) !== String(pin)) return showFormError('loginError', '간편 비밀번호가 맞지 않습니다. 다시 확인해 주세요.');
    setMoaManualLogout(false);
    B.setSession({ phone: user.phone, autoLogin: $('loginAuto').checked, at: new Date().toISOString() });
    enterApp(user);
    toast(user.name + '님, 반갑습니다!');
  }

  function doSignup() {
    $('signupError').hidden = true;
    var name = $('signupName').value.trim();
    var phone = B.canonicalPhone($('signupPhone').value);
    var pin = $('signupPin').value;
    var pin2 = $('signupPin2').value;
    if (!name) return showFormError('signupError', '이름을 입력해 주세요.');
    if (!validatePhone(phone)) return showFormError('signupError', '휴대폰 번호를 정확히 입력해 주세요. (예: 010-1234-5678)');
    if (!/^\d{4,6}$/.test(pin)) return showFormError('signupError', '간편 비밀번호는 숫자 4~6자리로 정해 주세요.');
    if (pin !== pin2) return showFormError('signupError', '간편 비밀번호가 서로 다릅니다. 다시 확인해 주세요.');
    if (!$('agree1').checked || !$('agree2').checked || !$('agree3').checked) {
      return showFormError('signupError', '가입을 위해 아래 3개 필수 동의 항목(이용약관·만 19세 이상 / 개인정보 수집·이용 및 제3자 제공 / 위치기반서비스 이용약관)을 모두 체크해 주세요.');
    }
    var users = B.loadUsers();
    if (findUserByPhone(users, phone)) return showFormError('signupError', '이미 가입된 휴대폰 번호입니다. [로그인] 탭에서 로그인해 주세요.');
    var now = new Date().toISOString();
    var user = {
      phone: phone, name: name, pin: pin, demo: false,
      points: 0, totalEarned: 0, totalUsed: 0, totalCalls: 0,
      home: { address: '', detail: '', lat: null, lng: null },
      favorites: [],
      ledger: [],
      agreed: { terms: true, privacy: true, location: true, age19: true, at: now, version: '2026-12-30' },
      createdAt: now
    };
    users[phone] = user;
    B.saveUsers(users);
    setMoaManualLogout(false);
    B.setSession({ phone: phone, autoLogin: $('signupAuto').checked, at: now });
    enterApp(user);
    toast('가입이 완료되었습니다. ' + name + '님, 반갑습니다!');
  }

  function doDemo() {
    var users = B.loadUsers();
    var phone = B.APP.demoPhone;
    var user = findUserByPhone(users, phone);
    if (!user) {
      var now = new Date().toISOString();
      user = {
        phone: phone, name: B.APP.demoName, pin: '0000', demo: true,
        points: 0, totalEarned: 0, totalUsed: 0, totalCalls: 0,
        home: { address: '', detail: '', lat: null, lng: null },
        favorites: [], ledger: [], createdAt: now
      };
      users[phone] = user;
      B.applyLedger(user, { type: 'demo', amount: B.APP.demoStartPoints, memo: '데모 체험 시작 포인트 (실제 가입 아님)' });
      B.saveUsers(users);
    }
    setMoaManualLogout(false);
    B.setSession({ phone: phone, autoLogin: true, at: new Date().toISOString(), demo: true });
    enterApp(user);
    toast('데모 체험을 시작합니다 — ' + B.APP.demoName + '님 (실제 가입 아님)');
  }

  /* ============================ 위치 / 지오코딩 ============================ */
  function setPickupStatus(cls, text) { state.pickupStatus = { cls: cls || '', text: text || '' }; paintPickupStatus(); }
  function paintPickupStatus() {
    var el = $('pickupStatus');
    el.className = 'status-line ' + state.pickupStatus.cls;
    el.textContent = state.pickupStatus.text;
  }
  function setDestStatus(cls, text) { state.destStatus = { cls: cls || '', text: text || '' }; paintDestStatus(); }
  function paintDestStatus() {
    var el = $('destStatus');
    el.className = 'status-line ' + state.destStatus.cls;
    el.textContent = state.destStatus.text;
  }

  function locateFail(msg) {
    state.locateBusy = false;
    var btn = $('btnMyLocation');
    btn.disabled = false; btn.textContent = '📍 내 위치';
    setPickupStatus('err', msg);
  }

  function locatePickup(auto) {
    if (state.locateBusy) return;
    if (!navigator.geolocation) {
      return locateFail('이 브라우저에서는 위치 기능을 사용할 수 없습니다. 출발지 주소를 직접 입력해 주세요.');
    }
    state.locateBusy = true;
    state.draft.autoLocated = true; saveDraft();
    var btn = $('btnMyLocation');
    btn.disabled = true; btn.textContent = '📍 찾는 중...';
    setPickupStatus('', '📍 현재 위치를 찾는 중입니다... (잠시만 기다려 주세요)');
    navigator.geolocation.getCurrentPosition(onGeoOk, onGeoErr, { enableHighAccuracy: true, timeout: 9000, maximumAge: 60000 });
  }

  function onGeoErr(err) {
    var msg = '위치 권한이 거부되었거나 위치를 확인하지 못했습니다. 출발지 주소를 직접 입력하면 그대로 호출할 수 있습니다.';
    if (err && err.code === 3) msg = '위치 확인 시간이 초과되었습니다. 출발지 주소를 직접 입력해 주세요.';
    locateFail(msg);
  }

  function onGeoOk(pos) {
    var lat = Math.round(pos.coords.latitude * 1e6) / 1e6;
    var lng = Math.round(pos.coords.longitude * 1e6) / 1e6;
    state.draft.pickup.lat = lat; state.draft.pickup.lng = lng;
    saveDraft();
    setPickupStatus('', '📍 위치 좌표 확인 완료 (위도 ' + lat + ', 경도 ' + lng + ') · 주소를 확인하는 중...');
    reverseGeocode(lat, lng).then(function (addr) {
      state.locateBusy = false;
      var btn = $('btnMyLocation');
      btn.disabled = false; btn.textContent = '📍 내 위치';
      if (addr) {
        state.draft.pickup.address = addr;
        $('pickupAddress').value = addr;
        setPickupStatus('ok', '📍 위치기반 자동 등록 완료 (위도 ' + lat + ', 경도 ' + lng + ') · 주소가 틀리면 직접 고쳐 주세요.');
      } else {
        setPickupStatus('warn', '위치 좌표는 확인했습니다(위도 ' + lat + ', 경도 ' + lng + '). 주소 변환에 실패했으니 출발지 주소를 직접 입력해 주세요.');
      }
      saveDraft();
      refreshFareUI({ resetManual: true });
    });
  }

  function reverseGeocode(lat, lng) {
    var url = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=' + lat + '&lon=' + lng + '&accept-language=ko&zoom=18';
    return fetchWithTimeout(url, 6000).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (!d) return '';
      var a = d.address || {};
      var si = a.province || a.state || '';
      var city = a.city || a.municipality || a.county || '';
      var gu = a.city_district || a.borough || a.county || a.suburb_county || '';
      var dong = a.suburb || a.neighbourhood || a.quarter || a.village || a.town || a.hamlet || a.district || '';
      var road = a.road || a.pedestrian || a.footway || a.residential || '';
      var num = a.house_number || '';
      var roadPart = road ? (road + (num ? ' ' + num : '')) : '';
      var parts = [];
      [si, city, gu].forEach(function (x) {
        x = String(x || '').trim();
        if (x && parts.indexOf(x) < 0) parts.push(x);
      });
      var addr = '';
      if (roadPart) {
        addr = parts.concat([roadPart]).join(' ');
        if (dong && addr.indexOf(dong) < 0) addr += ' (' + dong + ')';
      } else {
        addr = parts.join(' ');
        if (dong && addr.indexOf(dong) < 0) addr = (addr ? addr + ' ' : '') + dong;
      }
      if (!addr && d.display_name) addr = String(d.display_name).replace(/^대한민국\s*,?\s*/, '');
      return addr;
    }).catch(function () { return ''; });
  }

  function scheduleDestGeocode() {
    clearTimeout(state.geocodeTimer);
    state.geocodeTimer = setTimeout(geocodeDest, 900);
  }

  function geocodeDest() {
    var d = state.draft.dest;
    var addr = (d.address || '').trim();
    if (!addr || addr.length < 4) {
      d.lat = null; d.lng = null; d.queriedAddress = '';
      setDestStatus('', '');
      refreshFareUI();
      return;
    }
    if (d.queriedAddress === addr) { refreshFareUI(); return; }
    if (state.geocodeBusy) { scheduleDestGeocode(); return; }
    state.geocodeBusy = true;
    d.queriedAddress = addr;
    setDestStatus('', '도착지 위치를 확인하는 중...');
    var url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&q=' + encodeURIComponent(addr) + '&limit=1&accept-language=ko&countrycodes=kr';
    fetchWithTimeout(url, 6000).then(function (r) { return r.ok ? r.json() : null; }).then(function (arr) {
      state.geocodeBusy = false;
      if (state.draft.dest.address !== addr) return; // 그 사이 바뀜
      if (Array.isArray(arr) && arr.length) {
        d.lat = Math.round(parseFloat(arr[0].lat) * 1e6) / 1e6;
        d.lng = Math.round(parseFloat(arr[0].lon) * 1e6) / 1e6;
        setDestStatus('ok', '도착지 위치 확인됨 · 직선거리 기준으로 예상 요금을 계산합니다.');
      } else {
        var g = guessCoordsFromAddress(addr);
        if (g) {
          d.lat = g.lat; d.lng = g.lng;
          setDestStatus('ok', '도착지 위치를 ' + g.name + ' 지역 기준(대략)으로 추정해 예상 요금을 계산합니다. 실제 요금은 배차 시 확정됩니다.');
        } else {
          d.lat = null; d.lng = null;
          setDestStatus('warn', '도착지 위치를 찾지 못해 기본 구간 요금으로 계산합니다. (실제 요금은 배차 시 확정)');
        }
      }
      saveDraft();
      refreshFareUI();
    }).catch(function () {
      state.geocodeBusy = false;
      if (state.draft.dest.address !== addr) return;
      var g2 = guessCoordsFromAddress(addr);
      if (g2) {
        d.lat = g2.lat; d.lng = g2.lng;
        setDestStatus('ok', '도착지 위치를 ' + g2.name + ' 지역 기준(대략)으로 추정해 예상 요금을 계산합니다. 실제 요금은 배차 시 확정됩니다.');
      } else {
        d.lat = null; d.lng = null;
        setDestStatus('warn', '도착지 위치를 확인하지 못해 기본 구간 요금으로 계산합니다. (실제 요금은 배차 시 확정)');
      }
      saveDraft();
      refreshFareUI();
    });
  }

  /* ============================ 요금 계산 / 렌더 ============================ */
  function contextFares() {
    var cfg = B.loadConfig();
    var d = state.draft;
    var dist = B.estimateDistanceKm(d.pickup, d.vias, d.dest);
    var res = B.computeChannelFares(cfg, { distanceKm: dist, viaCount: d.vias.filter(function (v) { return (v.address || '').trim(); }).length, at: new Date() });
    res.cfg = cfg;
    return res;
  }

  function autoFareFor(fares, channel, bothChoice) {
    if (channel === 'logi') return { value: fares.logi.total, channelKey: 'logi', label: '로지(Logi) 설정 요금' };
    if (channel === 'callmanner') return { value: fares.callmanner.total, channelKey: 'callmanner', label: '콜마너(CallManner) 설정 요금' };
    var L = fares.logi.total, C = fares.callmanner.total;
    if (bothChoice === 'low') {
      return { value: Math.min(L, C), channelKey: (C <= L ? 'callmanner' : 'logi'), label: '낮은 금액 자동 선택' };
    }
    return { value: Math.max(L, C), channelKey: (L >= C ? 'logi' : 'callmanner'), label: '높은 금액 자동 선택(배차 유리)' };
  }

  function channelsFor(channel, cfg) {
    if (channel === 'both') {
      var list = [];
      if (cfg.logi.enabled) list.push('logi');
      if (cfg.callmanner.enabled) list.push('callmanner');
      if (!list.length) list = ['logi', 'callmanner'];
      return list;
    }
    return [channel];
  }

  function refreshFareUI(opts) {
    opts = opts || {};
    if (!state.draft) return;
    var d = state.draft;
    var fares = contextFares();
    var auto = autoFareFor(fares, d.channel, d.bothChoice);
    if (d.fareSource !== 'manual' || opts.resetManual) { d.fare = auto.value; d.fareSource = 'auto'; }
    d.fare = Math.max(0, Math.round(Number(d.fare) || 0));

    // 포인트 사용 상한 자동 조정 (보유 포인트·호출 요금 초과 불가)
    var maxUse = Math.min(state.user.points || 0, d.fare);
    if (d.pointsUsed > maxUse) d.pointsUsed = maxUse;
    if (d.pointsUsed < 0) d.pointsUsed = 0;

    renderChannelOptions(fares);
    renderFareCompare(fares, auto);
    state.cfgSig = JSON.stringify(fares.cfg);
    if (document.activeElement !== $('fareInput')) $('fareInput').value = d.fare;
    renderFareBreakdown(fares, auto);
    renderPointsUI();
    saveDraft();
  }

  function renderChannelOptions(fares) {
    var cfg = fares.cfg;
    var d = state.draft;
    var bothDisabled = !(cfg.logi.enabled && cfg.callmanner.enabled) && (cfg.logi.enabled || cfg.callmanner.enabled);
    var allDisabled = !cfg.logi.enabled && !cfg.callmanner.enabled;
    if (bothDisabled && d.channel === 'both') d.channel = cfg.logi.enabled ? 'logi' : 'callmanner';
    if (!cfg.logi.enabled && d.channel === 'logi' && !allDisabled) d.channel = cfg.callmanner.enabled ? 'callmanner' : 'both';
    if (!cfg.callmanner.enabled && d.channel === 'callmanner' && !allDisabled) d.channel = cfg.logi.enabled ? 'logi' : 'both';

    var html = '';
    html += '<label class="ch-opt' + (d.channel === 'both' ? ' active' : '') + (bothDisabled ? ' disabled' : '') + '">' +
      '<input type="radio" name="ch" data-channel="both" value="both"' + (d.channel === 'both' ? ' checked' : '') + (bothDisabled ? ' disabled' : '') + '>' +
      '<span class="ch-main"><span class="ch-title">로지 + 콜마너 동시 접수 <span class="badge gold">추천</span></span>' +
      '<span class="ch-sub">두 배차망에 동시에 접수해 배차 가능성을 높여요 · 로지 ' + B.won(fares.logi.total) + ' / 콜마너 ' + B.won(fares.callmanner.total) + '</span></span>' +
      '<span class="ch-fare">' + B.won(Math.max(fares.logi.total, fares.callmanner.total)) + '~</span></label>';

    [['logi', '로지(Logi)'], ['callmanner', '콜마너(CallManner)']].forEach(function (pair) {
      var key = pair[0], label = pair[1], ch = cfg[key];
      var dis = !ch.enabled && !allDisabled;
      html += '<label class="ch-opt' + (d.channel === key ? ' active' : '') + (dis ? ' disabled' : '') + '">' +
        '<input type="radio" name="ch" data-channel="' + key + '" value="' + key + '"' + (d.channel === key ? ' checked' : '') + (dis ? ' disabled' : '') + '>' +
        '<span class="ch-main"><span class="ch-title">' + label + (dis ? ' <span class="badge muted">관리자 설정에서 꺼짐</span>' : '') + '</span>' +
        '<span class="ch-sub">' + B.MODE_LABEL[ch.mode] + ' · 설정 요금 ' + B.won(fares[key].total) + '</span></span>' +
        '<span class="ch-fare">' + B.won(fares[key].total) + '</span></label>';
    });
    $('channelOptions').innerHTML = html;
  }

  function renderFareCompare(fares, auto) {
    var d = state.draft, cfg = fares.cfg;
    var html = '';
    if (d.channel === 'both') {
      var L = fares.logi.total, C = fares.callmanner.total;
      var high = Math.max(L, C), low = Math.min(L, C);
      var sameFare = high === low;
      var highCh = L >= C ? '로지' : '콜마너', lowCh = L <= C ? '로지' : '콜마너';
      html += '<div class="fc-row">' +
        '<button type="button" class="fc-card' + (d.bothChoice !== 'low' ? ' active' : '') + '" data-both="high">' +
        '<div class="fc-name">높은 금액 자동 입력 <span class="fc-rec">추천</span></div>' +
        '<div class="fc-amt">' + B.won(high) + '</div><div class="fc-sub">' + (sameFare ? '로지·콜마너 동일 요금' : highCh + ' 설정가 · 배차가 빨라져요') + '</div></button>' +
        '<button type="button" class="fc-card' + (d.bothChoice === 'low' ? ' active' : '') + '" data-both="low">' +
        '<div class="fc-name">낮은 금액 자동 입력</div>' +
        '<div class="fc-amt">' + B.won(low) + '</div><div class="fc-sub">' + (sameFare ? '로지·콜마너 동일 요금' : lowCh + ' 설정가 · 더 저렴해요') + '</div></button>' +
        '</div>';
      html += '<div class="fc-row" style="margin-top:8px">' +
        '<div class="fc-card' + (auto.channelKey === 'logi' ? ' active' : '') + '" style="cursor:default"><div class="fc-name">로지(Logi) 설정 요금</div><div class="fc-amt">' + B.won(L) + '</div><div class="fc-sub">' + B.esc(fares.logi.tierLabel) + '</div></div>' +
        '<div class="fc-card' + (auto.channelKey === 'callmanner' ? ' active' : '') + '" style="cursor:default"><div class="fc-name">콜마너(CallManner) 설정 요금</div><div class="fc-amt">' + B.won(C) + '</div><div class="fc-sub">' + B.esc(fares.callmanner.tierLabel) + '</div></div>' +
        '</div>';
    } else {
      var key = d.channel === 'logi' ? 'logi' : 'callmanner';
      var f = fares[key];
      html += '<div class="fc-card active" style="cursor:default"><div class="fc-name">' + (key === 'logi' ? '로지(Logi)' : '콜마너(CallManner)') + ' 설정 요금 자동 입력</div>' +
        '<div class="fc-amt">' + B.won(f.total) + '</div><div class="fc-sub">' + B.esc(f.tierLabel) + (f.nightApplied ? ' · 심야할증 ' + f.nightPct + '% 적용' : '') + '</div></div>';
    }
    $('fareCompare').innerHTML = html;
  }

  function renderFareBreakdown(fares, auto) {
    var d = state.draft, cfg = fares.cfg;
    var key = d.channel === 'both' ? auto.channelKey : (d.channel === 'logi' ? 'logi' : 'callmanner');
    var f = fares[key];
    var name = key === 'logi' ? '로지(Logi)' : '콜마너(CallManner)';
    var rows = '';
    rows += '<div class="bd-row"><span>' + name + ' 기본 요금 (' + B.esc(f.tierLabel) + ')</span><b>' + B.won(f.base) + '</b></div>';
    rows += '<div class="bd-row"><span>경유지 ' + f.viaCount + '곳 × ' + B.won(f.viaFee) + '</span><b>' + B.won(f.via) + '</b></div>';
    rows += '<div class="bd-row"><span>심야할증 ' + f.nightPct + '% (' + B.esc(cfg[key].nightFrom) + '~' + B.esc(cfg[key].nightTo) + ')</span><b>' + (f.nightApplied ? B.won(f.night) : '해당 없음') + '</b></div>';
    if (fares.distanceKm != null) rows += '<div class="bd-row"><span>예상 주행거리 (직선 × 1.3)</span><b>약 ' + fares.distanceKm + 'km</b></div>';
    rows += '<div class="bd-row bd-total"><span>' + name + ' 기준 예상 요금</span><b>' + B.won(f.total) + '</b></div>';
    if (d.fareSource === 'manual') {
      rows += '<div class="bd-row" style="margin-top:4px"><span>현재 호출 요금은 직접 수정한 금액입니다.</span><button type="button" class="link-btn" id="btnResetFare" style="min-height:34px;font-size:.84rem">자동 금액(' + B.won(auto.value) + ')으로 되돌리기</button></div>';
    }
    $('fareBreakdown').innerHTML = rows;
    $('fareSourceBadge').textContent = d.fareSource === 'manual' ? '직접 수정한 요금' : (auto.label.indexOf('높은') >= 0 ? '높은 금액 자동 입력' : auto.label.indexOf('낮은') >= 0 ? '낮은 금액 자동 입력' : '설정 요금 자동 입력');
    $('fareSourceBadge').style.background = d.fareSource === 'manual' ? '#FDE9D6' : '';
  }

  function renderPointsUI() {
    var d = state.draft;
    var balance = state.user.points || 0;
    var fare = d.fare || 0;
    var used = Math.min(d.pointsUsed || 0, balance, fare);
    d.pointsUsed = used;
    var pay = Math.max(0, fare - used);
    $('pointCardBalance').textContent = B.num(balance) + 'P';

    var presets = $('pointPresets').querySelectorAll('.p-btn');
    for (var i = 0; i < presets.length; i++) {
      var b = presets[i];
      var add = Number(b.getAttribute('data-add') || 0);
      var act = b.getAttribute('data-act');
      if (add) b.disabled = (balance < add || fare < add);
      if (act === 'all') b.disabled = !(balance > 0 && fare > 0);
      if (act === 'reset') b.disabled = !(used > 0);
    }

    var html;
    if (used > 0) {
      html = '호출 요금 <b>' + B.won(fare) + '</b> <span class="pc-minus">- 포인트 사용 ' + B.won(used) + '</span>' +
        '<span class="pc-big">= 최종 결제 예상액 ' + B.won(pay) + '</span>' +
        '<span style="display:block;font-size:.78rem;font-weight:600;color:#D9CDAE;margin-top:3px">남은 보유 포인트 ' + B.won(Math.max(0, balance - used)) + ' · 운행 완료 시 +' + B.won(B.loadConfig().earnPoints) + ' 적립</span>';
    } else {
      html = '선택한 포인트 없음 (사용 안함)<span class="pc-big">호출 요금 ' + B.won(fare) + ' · 최종 결제 예상액 ' + B.won(pay) + '</span>';
    }
    $('pointCalc').innerHTML = html;
  }

  /* ============================ 호출 탭 렌더 ============================ */
  function renderHeader() {
    var u = state.user;
    $('hdrPointsVal').textContent = B.num(u.points || 0) + 'P';
    $('demoBadge').hidden = !u.demo;
  }

  function renderViaList() {
    var d = state.draft;
    var list = $('viaList');
    if (!d.vias.length) {
      list.innerHTML = '<div class="status-line">경유지가 없습니다. 필요하면 아래 [+ 경유지 추가]를 눌러 주세요.</div>';
    } else {
      var html = '';
      d.vias.forEach(function (v, i) {
        html += '<div class="via-item">' +
          '<input class="via-addr" type="text" data-via="' + i + '" value="' + B.esc(v.address || '') + '" placeholder="경유지 ' + (i + 1) + ' 주소" autocomplete="off">' +
          '<span class="via-tools">' +
          '<button type="button" class="icon-btn" data-via-up="' + i + '" aria-label="위로"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
          '<button type="button" class="icon-btn" data-via-down="' + i + '" aria-label="아래로"' + (i === d.vias.length - 1 ? ' disabled' : '') + '>↓</button>' +
          '<button type="button" class="icon-btn del" data-via-del="' + i + '" aria-label="삭제">✕</button>' +
          '</span></div>';
      });
      list.innerHTML = html;
    }
    var n = d.vias.length;
    var cfg = B.loadConfig();
    $('viaHint').textContent = n > 0 ? n + '곳 · 경유지 추가금 자동 반영' : '선택 · 추가금 자동 반영';
    void cfg;
  }

  function renderFavChips() {
    var favs = state.user.favorites || [];
    var el = $('favChips');
    if (!favs.length) {
      el.innerHTML = '<span class="hint">아직 등록한 곳이 없어요. [자주 가는 곳 관리]에서 추가해 보세요.</span>';
      return;
    }
    var html = '';
    favs.forEach(function (f) {
      html += '<span style="display:inline-flex;gap:4px;align-items:center">' +
        '<button type="button" class="chip" data-fav-dest="' + B.esc(f.id) + '">⭐ ' + B.esc(f.name) + ' <span class="sub">' + B.esc(shortAddr(f.address)) + '</span></button>' +
        '<button type="button" class="chip small" data-fav-via="' + B.esc(f.id) + '">경유로</button></span>';
    });
    el.innerHTML = html;
  }
  function shortAddr(a) {
    a = String(a || '');
    return a.length > 14 ? a.slice(0, 13) + '…' : a;
  }

  function recentDestinations() {
    var calls = B.loadCalls().filter(function (c) { return c.userPhone === state.user.phone && c.destination && c.destination.address && c.status !== 'cancelled'; });
    var seen = {}, out = [];
    for (var i = calls.length - 1; i >= 0 && out.length < 5; i--) {
      var a = calls[i].destination.address;
      if (seen[a]) continue;
      seen[a] = true;
      out.push(a);
    }
    return out;
  }
  function renderRecentChips() {
    var list = recentDestinations();
    var el = $('recentChips');
    if (!list.length) { el.innerHTML = '<span class="hint">최근 도착지가 아직 없어요.</span>'; return; }
    el.innerHTML = list.map(function (a) {
      return '<button type="button" class="chip small" data-recent="' + B.esc(a) + '">🕘 ' + B.esc(a) + '</button>';
    }).join('');
  }

  function syncInputsFromDraft() {
    var d = state.draft;
    if (document.activeElement !== $('pickupAddress')) $('pickupAddress').value = d.pickup.address || '';
    if (document.activeElement !== $('pickupDetail')) $('pickupDetail').value = d.pickup.detail || '';
    if (document.activeElement !== $('destAddress')) $('destAddress').value = d.dest.address || '';
    if (document.activeElement !== $('memoInput')) $('memoInput').value = d.memo || '';
    $('gearSeg').querySelectorAll('.seg-btn').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-gear') === d.gear); });
    $('carTypeChips').querySelectorAll('.chip').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-type') === d.carType); });
  }

  function renderActiveCallCard() {
    var calls = B.loadCalls().filter(function (c) { return c.userPhone === state.user.phone; });
    var active = null;
    for (var i = calls.length - 1; i >= 0; i--) {
      if (calls[i].status !== 'done' && calls[i].status !== 'cancelled') { active = calls[i]; break; }
    }
    var card = $('activeCallCard');
    if (!active) { card.hidden = true; state.activeCardSig = ''; return; }
    var sig = active.id + '|' + active.status + '|' + active.fare.finalFare + '|' + (active.fare.increases || []).length + '|' + (active.reDispatchCount || 0) + '|' + (active.driver ? active.driver.name : '');
    if (sig === state.activeCardSig && !card.hidden) return;
    state.activeCardSig = sig;
    card.hidden = false;
    card.innerHTML = '<span class="ac-ico">🚗</span><span class="ac-main"><span class="ac-title">진행 중인 호출 · ' + B.esc(B.statusLabel(active)) + '</span>' +
      '<span class="ac-sub">' + B.esc(active.id) + ' · ' + B.esc(shortAddr(active.pickup.address)) + ' → ' + B.esc(shortAddr(active.destination.address)) + ' · ' + B.won(active.fare.finalFare) + '</span></span>' +
      '<span class="ac-go">보기 ›</span>';
  }

  function renderCallTab() {
    syncInputsFromDraft();
    paintPickupStatus();
    paintDestStatus();
    renderViaList();
    renderFavChips();
    renderRecentChips();
    renderActiveCallCard();
    renderInstallBanner();
    refreshFareUI();
  }

  /* ============================ 이용내역 / 포인트 / 내정보 ============================ */
  function userCalls() {
    return B.loadCalls().filter(function (c) { return c.userPhone === state.user.phone; }).slice().reverse();
  }

  function statusBadge(call) {
    var status = call.status;
    var cls = status === 'done' ? 'ok' : status === 'cancelled' ? 'danger' : (status === 'received' || status === 'sent') ? 'test' : 'info';
    return '<span class="badge ' + cls + '">' + B.esc(B.statusLabel(call)) + '</span>';
  }

  function renderHistory() {
    var calls = userCalls();
    var doneCount = calls.filter(function (c) { return c.status === 'done'; }).length;
    var html = '<h2 class="tab-title">🧾 이용 내역</h2>';
    html += '<div class="stat-grid">' +
      '<div class="stat-box"><div class="sb-label">전체 호출</div><div class="sb-val">' + calls.length + '회</div></div>' +
      '<div class="stat-box"><div class="sb-label">운행 완료</div><div class="sb-val">' + doneCount + '회</div></div>' +
      '<div class="stat-box gold"><div class="sb-label">누적 이용</div><div class="sb-val">' + (state.user.totalCalls || 0) + '회</div></div>' +
      '</div>';
    if (!calls.length) {
      html += '<div class="card" style="margin-top:12px"><div class="empty">아직 호출한 내역이 없습니다.<br>[호출] 탭에서 대리운전을 불러 보세요 🚗</div></div>';
    } else {
      html += '<div style="margin-top:12px">';
      calls.forEach(function (c) {
        var viaTxt = (c.waypoints && c.waypoints.length) ? ' · 경유 ' + c.waypoints.length + '곳' : '';
        var inc = (c.fare.finalFare || 0) - (c.fare.originalFare || 0);
        html += '<button type="button" class="call-item" data-open-call="' + B.esc(c.id) + '">' +
          '<div class="ci-top"><span class="ci-id">' + B.esc(c.id) + ' · ' + B.fmtDateTime(c.createdAt) + '</span>' + statusBadge(c) + '</div>' +
          '<div class="ci-route">' + B.esc(shortAddr(c.pickup.address) + (c.pickup.detail ? ' (' + c.pickup.detail + ')' : '')) + ' <span class="arrow">→</span> ' + B.esc(shortAddr(c.destination.address)) + viaTxt + '</div>' +
          '<div class="ci-meta"><span>최종 요금 <b>' + B.won(c.fare.finalFare) + '</b>' + (inc > 0 ? ' (인상 +' + B.won(inc) + ')' : '') + '</span>' +
          '<span>' + (c.pointsUsed > 0 ? '포인트 -' + B.won(c.pointsUsed) + ' · ' : '') + '결제 <b>' + B.won(Math.max(0, c.fare.finalFare - (c.pointsUsed || 0))) + '</b></span></div>' +
          '</button>';
      });
      html += '</div>';
    }
    $('tab-history').innerHTML = html;
  }

  function ledgerIcon(type) {
    return type === 'earn' ? '⭐' : type === 'use' ? '🎟️' : type === 'refund' ? '↩️' : type === 'demo' ? '🎁' : type === 'admin_add' ? '🛠️' : '➖';
  }

  function renderPoints() {
    var u = state.user;
    var cfg = B.loadConfig();
    var html = '<h2 class="tab-title">💰 내 포인트</h2>';
    html += '<div class="stat-grid">' +
      '<div class="stat-box gold"><div class="sb-label">보유 포인트</div><div class="sb-val">' + B.num(u.points || 0) + 'P</div></div>' +
      '<div class="stat-box"><div class="sb-label">누적 적립</div><div class="sb-val">' + B.num(u.totalEarned || 0) + 'P</div></div>' +
      '<div class="stat-box"><div class="sb-label">누적 이용</div><div class="sb-val">' + (u.totalCalls || 0) + '회</div></div>' +
      '</div>';
    html += '<div class="notice-line" style="margin-top:10px">🎁 대리운전 1회 이용(운행 완료) 시 <b>' + B.num(cfg.earnPoints) + '원</b> 포인트가 자동 적립됩니다. 포인트는 호출 요금에서 1,000원 단위로 누적 사용할 수 있고, 호출 취소 시 전액 환급됩니다. (무상 프로모션 포인트 · 현금 환급 불가)</div>';
    html += '<div class="section-label">적립 · 사용 · 환급 내역</div>';
    var ledger = Array.isArray(u.ledger) ? u.ledger : [];
    if (!ledger.length) {
      html += '<div class="card"><div class="empty">아직 포인트 내역이 없습니다.<br>첫 대리운전을 이용하면 1,000원이 자동 적립돼요.</div></div>';
    } else {
      html += '<div class="card list-card">';
      ledger.forEach(function (r) {
        var meta = B.LEDGER_LABEL[r.type] || { label: r.type, cls: 'earn' };
        var plus = r.amount >= 0;
        html += '<div class="ledger-item">' +
          '<span class="lg-ico">' + ledgerIcon(r.type) + '</span>' +
          '<span class="lg-main"><span class="lg-memo">' + B.esc(r.memo || meta.label) + ' <span class="badge muted">' + B.esc(meta.label) + '</span></span>' +
          '<span class="lg-sub">' + B.fmtFullDateTime(r.at) + (r.callId ? ' · ' + B.esc(r.callId) : '') + '</span></span>' +
          '<span class="lg-amt ' + (plus ? 'plus' : 'minus') + '">' + (plus ? '+' : '-') + B.won(Math.abs(r.amount)) + '<span class="lg-bal">잔액 ' + B.num(r.balanceAfter) + 'P</span></span>' +
          '</div>';
      });
      html += '</div>';
    }
    $('tab-points').innerHTML = html;
  }

  function renderMe() {
    var u = state.user;
    var html = '<h2 class="tab-title">👤 내 정보</h2>';
    html += '<div class="card">' +
      '<div class="me-row"><span class="mr-k">이름</span><span class="mr-v">' + B.esc(u.name) + (u.demo ? ' <span class="badge demo">데모 체험</span>' : '') + '</span></div>' +
      '<div class="me-row"><span class="mr-k">휴대폰</span><span class="mr-v">' + B.esc(u.phone) + '</span></div>' +
      ((u.source === 'moa' || u.moaMemberId) ? '<div class="me-row"><span class="mr-k">로그인 연동</span><span class="mr-v"><span class="badge info" id="moaLinkBadge">우리동네 모아 연동 로그인</span></span></div>' : '') +
      '<div class="me-row"><span class="mr-k">보유 포인트</span><span class="mr-v">' + B.num(u.points || 0) + 'P</span></div>' +
      '<div class="me-row"><span class="mr-k">우리집</span><span class="mr-v">' + (u.home && u.home.address ? B.esc(u.home.address) + (u.home.detail ? ' (' + B.esc(u.home.detail) + ')' : '') : '미등록') + '</span></div>' +
      '<div class="me-row"><span class="mr-k">자주 가는 곳</span><span class="mr-v">' + ((u.favorites || []).length) + '곳</span></div>' +
      '<div class="me-row"><span class="mr-k">가입일</span><span class="mr-v">' + B.fmtFullDateTime(u.createdAt).slice(0, 10) + '</span></div>' +
      '</div>';
    html += '<div class="me-actions">' +
      (!isStandaloneMode() && !isInstallDone() ? '<button type="button" class="btn ghost" data-me="install">📲 홈 화면에 앱 설치</button>' : '') +
      '<button type="button" class="btn ghost" data-me="home">🏠 우리집 주소 ' + (u.home && u.home.address ? '수정' : '등록') + '</button>' +
      '<button type="button" class="btn ghost" data-me="fav">⭐ 자주 가는 곳 관리</button>' +
      '<button type="button" class="btn ghost" data-me="pin">🔑 간편 비밀번호 변경</button>' +
      '<button type="button" class="btn ghost" data-me="notify">🔔 알림 허용 (기사 배정·취소 알림)</button>' +
      '<button type="button" class="btn ghost" data-me="logout">🚪 로그아웃</button>' +
      '<button type="button" class="btn danger" data-me="delete">🗑️ 회원 탈퇴 및 데이터 삭제</button>' +
      '</div>';
    html += '<div class="legal-notice" style="margin-top:12px">' +
      '<p><b>바로안심 대리</b> v' + B.APP.version + ' · 호출·배차 요청을 제휴 배차망에 전달하는 중개 플랫폼입니다.</p>' +
      '<p>대리운전 보험 가입 및 사고 처리는 배정된 업체·기사 기준을 따르며, 차량 내 귀중품 확인과 보험 증권 확인을 권장합니다.</p>' +
      '<p class="legal-links"><a href="./terms.html" target="_blank" rel="noopener">이용약관</a> · <a href="./privacy.html" target="_blank" rel="noopener">개인정보처리방침</a> · <a href="./terms.html#location" target="_blank" rel="noopener">위치기반서비스 약관</a> · <a href="./account-delete.html" target="_blank" rel="noopener">회원탈퇴 안내</a></p>' +
      '</div>';
    $('tab-me').innerHTML = html;
  }

  function renderAll() {
    renderHeader();
    renderCallTab();
    renderHistory();
    renderPoints();
    renderMe();
  }

  /* ============================ 탭 전환 ============================ */
  function switchTab(tab) {
    state.tab = tab;
    ['call', 'history', 'points', 'me'].forEach(function (t) {
      $('tab-' + t).hidden = t !== tab;
    });
    document.querySelectorAll('.nav-btn').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-tab') === tab); });
    if (tab === 'history') renderHistory();
    if (tab === 'points') renderPoints();
    if (tab === 'me') renderMe();
    if (tab === 'call') { renderCallTab(); }
    window.scrollTo(0, 0);
  }

  /* ============================ 우리집 / 자주 가는 곳 ============================ */
  function openHomeModal(from) {
    state.homeFrom = from || 'dest';
    var home = state.user.home || { address: '', detail: '' };
    $('homeModalBody').innerHTML =
      '<div class="notice-line" style="margin-top:0">🏠 우리집 주소를 등록해 두면 도착지에서 [🏠 우리집] 버튼 한 번으로 바로 입력됩니다.</div>' +
      '<label class="field"><span>우리집 주소</span><input id="homeAddrInput" class="input" type="text" placeholder="예: 경기도 안산시 단원구 고잔로 100" value="' + B.esc(home.address || '') + '"></label>' +
      '<label class="field"><span>상세 위치 (선택)</span><input id="homeDetailInput" class="input" type="text" placeholder="예: 101동 1203호, 정문 앞" value="' + B.esc(home.detail || '') + '"></label>' +
      (home.address ? '<button type="button" id="btnHomeDelete" class="btn danger block" style="margin-top:12px">우리집 주소 삭제</button>' : '') +
      '<div class="sheet-actions" style="margin-top:14px"><button type="button" id="btnHomeSave" class="btn primary big">🏠 우리집으로 저장</button></div>';
    $('homeModal').hidden = false;
    setTimeout(function () { var el = $('homeAddrInput'); if (el) el.focus(); }, 60);
  }
  function closeHomeModal() { $('homeModal').hidden = true; }

  function saveHome() {
    var addr = $('homeAddrInput').value.trim();
    var detail = $('homeDetailInput').value.trim();
    if (!addr) { toast('우리집 주소를 입력해 주세요.'); return; }
    refreshUser(function (u) { u.home = { address: addr, detail: detail, lat: null, lng: null }; });
    closeHomeModal();
    toast('🏠 우리집 주소가 저장되었습니다.');
    if (state.tab === 'me') renderMe();
    renderFavChips();
    if (state.homeFrom === 'dest') {
      setDestination(addr, null, null);
    }
  }
  function deleteHome() {
    refreshUser(function (u) { u.home = { address: '', detail: '', lat: null, lng: null }; });
    closeHomeModal();
    toast('우리집 주소를 삭제했습니다.');
    if (state.tab === 'me') renderMe();
  }

  function setDestination(address, lat, lng) {
    var d = state.draft.dest;
    d.address = address;
    d.lat = (lat == null ? null : lat); d.lng = (lng == null ? null : lng);
    d.queriedAddress = (lat != null ? address : '');
    $('destAddress').value = address;
    if (lat == null) { setDestStatus('', ''); geocodeDest(); }
    else { setDestStatus('ok', '도착지 위치 확인됨 · 거리 기준으로 예상 요금을 계산합니다.'); refreshFareUI({ resetManual: true }); }
    saveDraft();
  }

  function openFavModal() {
    state.favEditingId = null;
    renderFavModal();
    $('favModal').hidden = false;
  }
  function closeFavModal() { $('favModal').hidden = true; state.favEditingId = null; }

  function renderFavModal() {
    var favs = state.user.favorites || [];
    var editing = null;
    if (state.favEditingId) editing = favs.filter(function (f) { return f.id === state.favEditingId; })[0] || null;
    var html = '<div class="notice-line" style="margin-top:0">⭐ 자주 가는 곳(사무실·본가·안산역·단골식당 등)을 저장해 두고 도착지로 한 번에 입력하세요. [경유로]를 누르면 경유지로 추가됩니다.</div>';
    if (!favs.length) {
      html += '<div class="empty">등록된 자주 가는 곳이 없습니다.</div>';
    } else {
      html += '<div class="card" style="margin-top:10px;padding:6px 12px">';
      favs.forEach(function (f) {
        html += '<div class="me-row" style="padding:10px 0">' +
          '<span class="mr-k" style="width:auto;flex:0 0 auto;color:var(--ink);font-weight:900">⭐ ' + B.esc(f.name) + '</span>' +
          '<span class="mr-v" style="flex:1;text-align:left;font-weight:600;font-size:.85rem;color:var(--muted)">' + B.esc(f.address) + '</span>' +
          '<span style="display:flex;gap:4px;flex:none">' +
          '<button type="button" class="chip small" data-fav-act="dest" data-id="' + B.esc(f.id) + '">도착</button>' +
          '<button type="button" class="chip small" data-fav-act="edit" data-id="' + B.esc(f.id) + '">수정</button>' +
          '<button type="button" class="chip small" data-fav-act="del" data-id="' + B.esc(f.id) + '" style="color:var(--danger)">삭제</button>' +
          '</span></div>';
      });
      html += '</div>';
    }
    html += '<div class="card" style="margin-top:10px">' +
      '<div class="card-head"><h2>' + (editing ? '✏️ 자주 가는 곳 수정' : '＋ 자주 가는 곳 추가') + '</h2></div>' +
      '<label class="field" style="margin-top:0"><span>이름 (예: 사무실, 본가, 안산역, 단골식당)</span><input id="favNameInput" class="input" type="text" maxlength="20" placeholder="예: 사무실" value="' + B.esc(editing ? editing.name : '') + '"></label>' +
      '<label class="field"><span>주소</span><input id="favAddrInput" class="input" type="text" maxlength="80" placeholder="예: 경기도 안산시 단원구 고잔로 100" value="' + B.esc(editing ? editing.address : '') + '"></label>' +
      '<div class="sheet-actions" style="margin-top:12px"><div class="row2">' +
      (editing ? '<button type="button" class="btn ghost" data-fav-act="cancel-edit">취소</button>' : '') +
      '<button type="button" class="btn primary" data-fav-act="save">' + (editing ? '수정 저장' : '⭐ 추가하기') + '</button>' +
      '</div></div></div>';
    $('favModalBody').innerHTML = html;
  }

  function handleFavAction(act, id) {
    var favs = state.user.favorites || [];
    var fav = favs.filter(function (f) { return f.id === id; })[0];
    if (act === 'dest' && fav) {
      setDestination(fav.address, null, null);
      closeFavModal(); switchTab('call');
      toast('⭐ ' + fav.name + ' 주소를 도착지로 입력했어요.');
    } else if (act === 'edit' && fav) {
      state.favEditingId = id; renderFavModal();
    } else if (act === 'del' && fav) {
      openConfirm({
        title: '자주 가는 곳 삭제', html: '<b>' + B.esc(fav.name) + '</b> (' + B.esc(fav.address) + ')을(를) 삭제할까요?', okText: '삭제', danger: true,
        onOk: function () {
          refreshUser(function (u) { u.favorites = (u.favorites || []).filter(function (f) { return f.id !== id; }); });
          if (state.favEditingId === id) state.favEditingId = null;
          renderFavModal(); renderFavChips(); if (state.tab === 'me') renderMe();
          toast('삭제했습니다.');
        }
      });
    } else if (act === 'cancel-edit') {
      state.favEditingId = null; renderFavModal();
    } else if (act === 'save') {
      var name = $('favNameInput').value.trim();
      var addr = $('favAddrInput').value.trim();
      if (!name) { toast('이름을 입력해 주세요. (예: 사무실)'); return; }
      if (!addr) { toast('주소를 입력해 주세요.'); return; }
      refreshUser(function (u) {
        u.favorites = Array.isArray(u.favorites) ? u.favorites : [];
        if (state.favEditingId) {
          u.favorites = u.favorites.map(function (f) {
            return f.id === state.favEditingId ? { id: f.id, name: name, address: addr } : f;
          });
        } else {
          u.favorites.push({ id: B.uid('fav'), name: name, address: addr });
        }
      });
      state.favEditingId = null;
      renderFavModal(); renderFavChips(); if (state.tab === 'me') renderMe();
      toast('⭐ 자주 가는 곳을 저장했습니다.');
    }
  }

  /* ============================ 호출 접수 ============================ */
  function submitCall() {
    var d = state.draft;
    if (!d.pickup.address.trim()) { toast('출발지 주소를 입력해 주세요.'); $('pickupAddress').focus(); return; }
    if (!d.dest.address.trim()) { toast('도착지 주소를 입력해 주세요.'); $('destAddress').focus(); return; }
    refreshFareUI();
    if (!(d.fare >= 1000)) { toast('호출 요금을 확인해 주세요. (1,000원 이상)'); $('fareInput').focus(); return; }
    var u = state.user;
    var used = Math.min(d.pointsUsed || 0, u.points || 0, d.fare);
    var pay = d.fare - used;
    var cfg = B.loadConfig();
    var chs = channelsFor(d.channel, cfg);
    var chNames = chs.map(function (c) { return B.CHANNEL_SHORT[c]; }).join(' + ');
    var viaHtml = d.vias.filter(function (v) { return (v.address || '').trim(); }).map(function (v, i) {
      return '<div class="kv-row"><span class="kv-k">경유지 ' + (i + 1) + '</span><span class="kv-v">' + B.esc(v.address) + '</span></div>';
    }).join('');
    var html =
      '<div class="kv-table" style="margin-bottom:10px">' +
      '<div class="kv-row"><span class="kv-k">출발지</span><span class="kv-v">' + B.esc(d.pickup.address) + (d.pickup.detail ? ' (' + B.esc(d.pickup.detail) + ')' : '') + '</span></div>' +
      viaHtml +
      '<div class="kv-row"><span class="kv-k">도착지</span><span class="kv-v">' + B.esc(d.dest.address) + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">차량</span><span class="kv-v">' + B.esc(d.gear) + ' · ' + B.esc(d.carType) + (d.memo ? ' · 메모: ' + B.esc(d.memo) : '') + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">접수 채널</span><span class="kv-v">' + B.esc(chNames) + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">요금</span><span class="kv-v">호출 요금 ' + B.won(d.fare) + (used > 0 ? ' · 포인트 사용 -' + B.won(used) : '') + ' → <b>현장 결제 예상 ' + B.won(pay) + '</b></span></div>' +
      '</div>' +
      '<div class="dlg-amt" style="margin-bottom:8px">최종 결제 예상액 <span class="to">' + B.won(pay) + '</span></div>' +
      '<p style="font-size:.85rem">바로안심 대리는 호출·배차 요청을 제휴 배차망(' + B.esc(chNames) + ')에 전달하는 중개 플랫폼입니다. 대리운전 보험 가입 및 사고 처리는 배정된 업체·기사 기준을 따릅니다.</p>' +
      '<p style="font-size:.85rem;margin-top:6px">운행 전 <b>차량 내 귀중품</b>을 확인하시고, <b>대리운전 보험 증권</b>(보장 한도)을 기사님께 확인하시길 권장합니다.</p>' +
      '<p class="confirm-note">확인을 누르면 위 내용으로 호출이 접수됩니다. 사용 포인트는 호출 취소 시 전액 환급됩니다.</p>';

    openConfirm({
      title: '🚗 호출 내용을 확인해 주세요', html: html, okText: '호출 접수', cancelText: '취소',
      onOk: function () { createCall(); }
    });
  }

  function createCall() {
    var d = state.draft;
    var cfg = B.loadConfig();
    var fares = contextFares();
    var now = new Date().toISOString();
    var calls = B.loadCalls();
    var users = B.loadUsers();
    var user = findUserByPhone(users, state.user.phone);
    if (!user) { toast('회원 정보를 찾을 수 없습니다. 다시 로그인해 주세요.'); return; }
    var id = B.genReceiptNo(calls, now);
    var fareVal = Math.max(0, Math.round(Number(d.fare) || 0));
    var used = Math.min(Math.max(0, Math.round(d.pointsUsed || 0)), user.points || 0, fareVal);
    var call = {
      id: id,
      userPhone: user.phone,
      customer: { name: user.name, phone: user.phone },
      createdAt: now,
      pickup: { address: d.pickup.address.trim(), detail: (d.pickup.detail || '').trim(), lat: d.pickup.lat, lng: d.pickup.lng },
      waypoints: d.vias.filter(function (v) { return (v.address || '').trim(); }).map(function (v) {
        return { address: v.address.trim(), lat: v.lat == null ? null : v.lat, lng: v.lng == null ? null : v.lng };
      }),
      destination: { address: d.dest.address.trim(), lat: d.dest.lat, lng: d.dest.lng },
      vehicle: { gear: d.gear, type: d.carType },
      memo: (d.memo || '').trim(),
      channel: d.channel,
      bothChoice: d.bothChoice,
      distanceKm: fares.distanceKm,
      fare: {
        originalFare: fareVal, finalFare: fareVal, increases: [], resendCount: 0,
        logiFare: fares.logi.total, callmannerFare: fares.callmanner.total,
        suggestedFare: fareVal,
        source: d.fareSource === 'manual' ? 'manual' : 'admin_config',
        autoBreakdown: {
          logi: fares.logi, callmanner: fares.callmanner
        }
      },
      pointsUsed: used,
      pointsRefunded: false,
      pointEarned: false, earnedPoints: 0,
      status: 'received',
      history: [{ at: now, status: 'received', by: 'user', memo: '호출 접수' + (used > 0 ? ' · 포인트 ' + used + '원 사용' : '') }],
      deliveries: {}, payloads: {}
    };
    if (used > 0) {
      B.applyLedger(user, { type: 'use', amount: -used, callId: id, memo: '대리운전 호출 포인트 사용' }, now);
    }
    calls.push(call);
    B.saveUsers(users);
    B.saveCalls(calls);
    state.user = user;

    // 초안의 포인트 사용은 접수 후 초기화 (요금·주소는 유지해 재호출 편하게)
    d.pointsUsed = 0;
    saveDraft();

    state.openCallId = id;
    try {
      if ('Notification' in window && Notification.permission === 'default' && Notification.requestPermission) {
        Notification.requestPermission().catch(function () {});
      }
    } catch (e) {}
    state.raisePendingAdd = 0; state.raiseFinal = null; state.raiseMode = 'add'; state.raiseCustomVal = '';
    state.showPayload = false; state.callSheetSig = '';
    renderHeader();
    refreshFareUI();
    renderActiveCallCard();
    renderCallSheet();
    $('callSheet').hidden = false;
    if (state.tab === 'history') renderHistory();
    if (state.tab === 'points') renderPoints();

    resendToChannels(call.id, cfg, false);
  }

  function tryWebhook(channel, chCfg, payload) {
    var headers = { 'Content-Type': 'application/json' };
    if (chCfg.authKey) headers[chCfg.headerName || 'Authorization'] = chCfg.authKey;
    var ctrl = null, timer = null;
    try { ctrl = new AbortController(); timer = setTimeout(function () { ctrl.abort(); }, 6500); } catch (e) {}
    return fetch(chCfg.endpoint, { method: 'POST', headers: headers, body: JSON.stringify(payload), signal: ctrl ? ctrl.signal : undefined })
      .then(function (res) {
        if (timer) clearTimeout(timer);
        if (res && res.ok) {
          return res.json().catch(function () { return null; }).then(function (j) {
            var out = { state: 'sent', mode: 'webhook', httpStatus: res.status, message: '웹훅 전송 성공 (HTTP ' + res.status + ')', at: new Date().toISOString() };
            if (j && typeof j === 'object') {
              var sf = j.suggestedFare != null ? j.suggestedFare : (j.fare && j.fare.suggestedFare);
              if (sf != null && !isNaN(Number(sf))) out.suggestedFare = Math.round(Number(sf));
            }
            return out;
          });
        }
        return { state: 'queued', mode: 'webhook', httpStatus: res ? res.status : null, message: '웹훅 응답 오류 (HTTP ' + (res ? res.status : '?') + ') · 대기열 보관', at: new Date().toISOString() };
      })
      .catch(function () {
        if (timer) clearTimeout(timer);
        return { state: 'queued', mode: 'webhook', httpStatus: null, message: '웹훅 연결 실패(미설정·CORS·시간초과) · 대기열 보관', at: new Date().toISOString() };
      });
  }

  function resendToChannels(callId, cfg, isResend, kind) {
    var channels = null;
    var first = B.loadCalls().filter(function (c) { return c.id === callId; })[0];
    if (!first) return Promise.resolve(null);
    channels = channelsFor(first.channel, cfg);
    first.payloads = first.payloads || {};
    first.deliveries = first.deliveries || {};
    channels.forEach(function (ch) {
      var chCfg = cfg[ch];
      first.payloads[ch] = B.buildChannelPayload(first, ch, cfg);
      first.deliveries[ch] = {
        state: 'sending', mode: chCfg.mode, httpStatus: null, resend: !!isResend,
        message: isResend ? (kind === 'redispatch' ? '기사 취소 자동 재등록 준비 중...' : '요금 인상 재전송 준비 중...') : '전송 준비 중...', at: new Date().toISOString()
      };
    });
    var cs = B.loadCalls();
    for (var i = 0; i < cs.length; i++) { if (cs[i].id === callId) { cs[i] = first; break; } }
    B.saveCalls(cs);
    if (state.openCallId === callId) { state.callSheetSig = ''; renderCallSheet(); }

    var chain = Promise.resolve();
    channels.forEach(function (ch) {
      chain = chain.then(function () {
        var chCfg = cfg[ch];
        var snapshot = B.loadCalls().filter(function (c) { return c.id === callId; })[0];
        if (!snapshot) return;
        var payload = snapshot.payloads[ch];
        var p;
        if (chCfg.mode === 'webhook' && chCfg.endpoint) {
          p = tryWebhook(ch, chCfg, payload);
        } else if (chCfg.mode === 'manual') {
          p = Promise.resolve({ state: 'queued', mode: 'manual', httpStatus: null, message: isResend ? (kind === 'redispatch' ? '기사 취소 자동 재등록 · 수동 복사 필요' : '요금 인상 재전송 대기 · 수동 복사 필요') : '수동 복사 모드 · 접수문 복사 후 직접 전달', at: new Date().toISOString() });
        } else {
          p = Promise.resolve({ state: 'queued', mode: 'test', httpStatus: null, message: isResend ? ((kind === 'redispatch' ? '기사 취소 자동 재등록' : '요금 인상 재전송') + ' · 연동 테스트(대기열 등록 완료)') : '연동 테스트(대기열 등록 완료)', at: new Date().toISOString() });
        }
        return p.then(function (delivery) {
          delivery.resend = !!isResend;
          var calls = B.loadCalls();
          var t = null;
          for (var k = 0; k < calls.length; k++) { if (calls[k].id === callId) { t = calls[k]; break; } }
          if (!t) return;
          t.deliveries = t.deliveries || {};
          t.deliveries[ch] = delivery;
          if (delivery.state === 'sent' && t.status === 'received') {
            t.status = 'sent';
            B.pushHistory(t, 'sent', 'adapter', B.CHANNEL_SHORT[ch] + ' 웹훅 전송 성공');
          }
          if (delivery.suggestedFare != null) t.fare.suggestedFare = delivery.suggestedFare;
          B.saveCalls(calls);
          if (state.openCallId === callId) { state.callSheetSig = ''; renderCallSheet(); }
          renderActiveCallCard();
        });
      });
    });
    return chain.then(function () {
      if (state.openCallId === callId) { state.callSheetSig = ''; renderCallSheet(); }
      renderActiveCallCard();
      if (state.tab === 'history') renderHistory();
      if (state.tab === 'points') renderPoints();
      var c = B.loadCalls().filter(function (x) { return x.id === callId; })[0];
      return c;
    });
  }

  /* ============================ 호출 상세 시트 ============================ */
  function findCall(id) {
    return B.loadCalls().filter(function (c) { return c.id === id; })[0] || null;
  }

  function openCallSheet(id) {
    state.openCallId = id;
    state.raisePendingAdd = 0; state.raiseFinal = null; state.raiseMode = 'add'; state.raiseCustomVal = '';
    state.showPayload = false; state.callSheetSig = '';
    renderCallSheet();
    $('callSheet').hidden = false;
  }

  function deliveryBadge(ch, delivery, prefix) {
    if (!delivery) return '';
    var cls = delivery.state === 'sent' ? 'ok' : delivery.state === 'sending' ? 'info' : (delivery.mode === 'test' ? 'test' : 'muted');
    if (delivery.mode === 'webhook' && delivery.state !== 'sent') cls = 'test';
    return '<span class="badge ' + cls + '">' + B.esc(prefix) + ' · ' + B.esc(delivery.message) + '</span>';
  }

  function buildCallSheetHtml(call) {
    var cfg = B.loadConfig();
    var f = call.fare || {};
    var incTotal = Math.max(0, (f.finalFare || 0) - (f.originalFare || 0));
    var pay = Math.max(0, (f.finalFare || 0) - (call.pointsUsed || 0));
    var chs = channelsFor(call.channel, cfg);
    var statusIdx = B.STATUS_ORDER.indexOf(call.status);
    var cancelled = call.status === 'cancelled';
    var done = call.status === 'done';
    var html = '';

    // 헤더 히어로
    html += '<div class="call-hero">' +
      '<div class="ch-id">접수번호 <b>' + B.esc(call.id) + '</b> · ' + B.fmtFullDateTime(call.createdAt) + '</div>' +
      '<div class="ch-status">' + B.esc(B.statusLabel(call)) + '</div>';
    if (done) html += '<div class="ch-done-note">🎉 운행이 완료되었습니다. ' + B.won(call.earnedPoints || 0) + ' 포인트가 자동 적립되었습니다.</div>';
    if (cancelled) html += '<div class="ch-done-note">호출이 취소되었습니다.' + (call.pointsUsed > 0 ? ' 사용한 포인트 ' + B.won(call.pointsUsed) + '가 환급되었습니다.' : '') + '</div>';
    html += '</div>';

    // 기사님 배정 정보
    if (call.driver) {
      var dv = call.driver;
      html += '<div class="driver-box"><span class="db-ico">🧑‍✈️</span><span class="db-main">' +
        '<span class="db-name">' + B.esc(dv.name) + ' <span class="badge info">' + B.esc(B.CHANNEL_SHORT[dv.channel] || dv.channel || '') + '</span>' + (dv.test ? ' <span class="badge muted">테스트 배정</span>' : '') + '</span>' +
        '<span class="db-sub">예상 도착 약 ' + dv.etaMin + '분 · 배정 시각 ' + B.fmtTime(dv.assignedAt) + '</span></span>' +
        (dv.phone ? '<a class="btn primary" href="tel:' + B.esc(B.onlyDigits(dv.phone)) + '">📞 전화</a>' : '<button type="button" class="btn primary" data-call-act="driverCall">📞 전화</button>') +
        '</div>';
    }

    // 타임라인
    html += '<div class="timeline">';
    B.STATUS_ORDER.forEach(function (st, i) {
      var cls = 'pending', dot = i + 1;
      if (!cancelled) {
        if (statusIdx > i) { cls = 'done'; dot = '✓'; }
        else if (statusIdx === i) { cls = (st === 'done' ? 'done' : 'current'); dot = (st === 'done' ? '✓' : i + 1); }
      } else if (i === 0) { cls = 'done'; dot = '✓'; }
      html += '<div class="tl-step ' + cls + '"><span class="tl-dot">' + dot + '</span><span class="tl-main">' +
        '<span class="tl-name">' + B.esc(B.STATUS_STEP_NAME[st]) + '</span><span class="tl-desc">';
      if (st === 'received') html += '호출이 접수되었습니다 · ' + B.fmtTime(call.createdAt);
      if (st === 'sent') {
        html += '로지·콜마너로 보낼 접수 페이로드를 ' + (cfg.logi.mode === 'webhook' && cfg.logi.endpoint || cfg.callmanner.mode === 'webhook' && cfg.callmanner.endpoint ? '전송합니다. 실패 시 대기열에 보관합니다.' : '접수 대기열에 등록했습니다.');
        html += '<span class="tl-badges">';
        chs.forEach(function (ch) { html += deliveryBadge(ch, call.deliveries && call.deliveries[ch], B.CHANNEL_SHORT[ch]); });
        if ((f.resendCount || 0) > 0) html += '<span class="badge info">요금 인상 재전송 × ' + f.resendCount + '</span>';
        if ((call.reDispatchCount || 0) > 0) html += '<span class="badge gold">기사 취소 자동 재등록 #' + call.reDispatchCount + '회</span>';
        html += '</span>';
      }
      if (st === 'assigned') html += call.driver ? (B.esc(call.driver.name) + ' · ' + B.esc(B.CHANNEL_SHORT[call.driver.channel] || '') + ' · 예상 도착 약 ' + call.driver.etaMin + '분 · ' + B.fmtTime(call.driver.assignedAt)) : '기사님이 배정되면 이 단계가 켜집니다.';
      if (st === 'driving') html += '기사님이 차량을 운행합니다.';
      if (st === 'done') html += '운행 완료 · 1회 이용 적립 ' + B.won(cfg.earnPoints) + ' 자동 지급';
      html += '</span></span></div>';
    });
    html += '</div>';

    // 경로 정보
    html += '<div class="kv-table">' +
      '<div class="kv-row"><span class="kv-k">출발지</span><span class="kv-v">' + B.esc(call.pickup.address) + (call.pickup.detail ? ' (' + B.esc(call.pickup.detail) + ')' : '') + '</span></div>';
    (call.waypoints || []).forEach(function (w, i) {
      html += '<div class="kv-row"><span class="kv-k">경유지 ' + (i + 1) + '</span><span class="kv-v">' + B.esc(w.address) + '</span></div>';
    });
    html += '<div class="kv-row"><span class="kv-k">도착지</span><span class="kv-v">' + B.esc(call.destination.address) + '</span></div>' +
      '<div class="kv-row"><span class="kv-k">차량</span><span class="kv-v">' + B.esc(call.vehicle.gear) + ' · ' + B.esc(call.vehicle.type) + '</span></div>' +
      (call.memo ? '<div class="kv-row"><span class="kv-k">요청 메모</span><span class="kv-v">' + B.esc(call.memo) + '</span></div>' : '') +
      '<div class="kv-row"><span class="kv-k">접수 채널</span><span class="kv-v">' + B.esc(chs.map(function (c) { return B.CHANNEL_SHORT[c]; }).join(' + ')) + ' (' + chs.map(function (c) { return B.MODE_LABEL[cfg[c].mode]; }).join(' / ') + ')</span></div>' +
      '</div>';

    // 요금 요약
    html += '<div class="fare-sum">' +
      '<div class="fs-row"><span>원래 호출 요금</span><b>' + B.won(f.originalFare) + '</b></div>' +
      (incTotal > 0 ? '<div class="fs-row"><span>요금 인상 누적 (' + (f.increases || []).length + '회)</span><b style="color:var(--gold-d)">+' + B.won(incTotal) + '</b></div>' : '') +
      '<div class="fs-row"><span>최종 호출 요금 (기사님 안내)</span><b>' + B.won(f.finalFare) + '</b></div>' +
      ((call.pointsUsed || 0) > 0 ? '<div class="fs-row"><span>포인트 사용 (고객 차감)</span><b style="color:var(--danger)">-' + B.won(call.pointsUsed) + (call.pointsRefunded ? ' (환급됨)' : '') + '</b></div>' : '') +
      '<div class="fs-row fs-final"><span>현장 결제 예상액</span><b>' + B.won(pay) + '</b></div>';
    if ((f.increases || []).length) {
      html += '<div class="fs-hist">' + f.increases.map(function (x) {
        return '<div><span>' + B.fmtTime(x.at) + ' · +' + B.won(x.added) + '</span><span>' + B.won(x.prevFare) + ' → ' + B.won(x.newFare) + '</span></div>';
      }).join('') + '</div>';
    }
    html += '<div class="fs-row" style="margin-top:6px;font-size:.78rem;font-weight:600"><span>설정 자동 계산 참고 (로지 ' + B.won(f.logiFare) + ' / 콜마너 ' + B.won(f.callmannerFare) + ')</span></div>';
    html += '</div>';

    // 요금 올리기 (접수 대기·배차 중)
    if (!cancelled && !done && statusIdx >= 0 && statusIdx <= 2) {
      var cur = f.finalFare || 0;
      var newFare = state.raiseFinal != null ? state.raiseFinal : cur + state.raisePendingAdd;
      var addTotal = Math.max(0, newFare - cur);
      var canRaise = newFare > cur;
      html += '<div class="raise-box" id="raiseBox">' +
        '<h3>🚀 배차가 늦어지나요? 요금 올리기</h3>' +
        '<div class="rb-sub">버튼을 누르면 <b>인상 예정 금액이 누적 합산</b>됩니다. 마지막에 [이 금액으로 요금 올리기]를 누르면 확인 후 로지·콜마너에 변경된 요금으로 재전송됩니다.</div>' +
        '<div class="raise-grid">' +
        '<button type="button" class="raise-btn" data-raise-add="3000">+3,000원</button>' +
        '<button type="button" class="raise-btn" data-raise-add="5000">+5,000원</button>' +
        '<button type="button" class="raise-btn" data-raise-add="7000">+7,000원</button>' +
        '<button type="button" class="raise-btn" data-raise-add="10000">+10,000원</button>' +
        '</div>' +
        '<div class="raise-direct">' +
        '<div class="seg small"><button type="button" class="seg-btn' + (state.raiseMode === 'add' ? ' active' : '') + '" data-raise-mode="add">추가 금액으로 담기</button><button type="button" class="seg-btn' + (state.raiseMode === 'final' ? ' active' : '') + '" data-raise-mode="final">최종 희망 요금으로 담기</button></div>' +
        '<div class="rd-row"><input id="raiseCustomInput" type="number" inputmode="numeric" step="1000" min="0" placeholder="' + (state.raiseMode === 'final' ? '최종 희망 요금 (예: 25000)' : '추가할 금액 (예: 4000)') + '" value="' + B.esc(state.raiseCustomVal) + '">' +
        '<button type="button" class="btn ghost" data-raise-act="custom">담기</button></div>' +
        '</div>' +
        '<div class="point-calc" style="margin-top:10px">현재 <b>' + B.won(cur) + '</b>' +
        (canRaise ? ' → 예정 <b>' + B.won(newFare) + '</b> (+' + B.won(addTotal) + ')' : ' · 아직 올린 금액 없음') +
        '<span class="pc-big">' + (call.pointsUsed > 0 ? '예상 현장 결제액: ' + B.won(Math.max(0, newFare - call.pointsUsed)) + ' (포인트 ' + B.won(call.pointsUsed) + ' 차감 후)' : '최종 호출 요금 ' + B.won(newFare)) + '</span></div>' +
        '<div class="sheet-actions" style="margin-top:10px">' +
        '<div class="row2">' +
        '<button type="button" class="btn ghost" data-raise-act="reset"' + (state.raisePendingAdd === 0 && state.raiseFinal == null ? ' disabled' : '') + '>초기화</button>' +
        '<button type="button" class="btn gold" data-raise-act="confirm"' + (canRaise ? '' : ' disabled') + '>이 금액으로 요금 올리기</button>' +
        '</div></div>' +
        '</div>';
    }

    // 진행 이력 + 알림 내역
    if ((call.history && call.history.length > 1) || (call.notifications && call.notifications.length)) {
      html += '<div class="card" style="padding:10px 12px;margin-bottom:12px">';
      if (call.notifications && call.notifications.length) {
        html += '<div class="section-label" style="margin:2px 0 4px">🔔 알림 내역</div>';
        call.notifications.slice().reverse().forEach(function (n) {
          html += '<div class="hist-item nt"><span class="hi-time">' + B.fmtDateTime(n.at) + '</span><span class="hi-text">' + B.esc(n.title) + ' — ' + B.esc(n.body) + '</span></div>';
        });
      }
      html += '<div class="section-label" style="margin:8px 0 4px">📜 진행 이력</div>';
      (call.history || []).slice().reverse().forEach(function (h) {
        var memo = h.memo || B.STATUS_LABEL[h.status] || h.status;
        var cls = (h.status === 'driver_cancel' || (h.memo && h.memo.indexOf('기사 취소') >= 0)) ? ' dc' : '';
        html += '<div class="hist-item' + cls + '"><span class="hi-time">' + B.fmtDateTime(h.at) + '</span><span class="hi-text">' + B.esc(memo) + '</span></div>';
      });
      html += '</div>';
    }

    // 관리자 설정 기준 안내
    if (f.source === 'admin_config') {
      html += '<p class="fineprint" style="margin-bottom:10px">ℹ️ 이 요금은 미연동 상태에서 /admin의 로지·콜마너 요금 설정을 기준으로 자동 입력된 금액입니다. 연동 후에는 배차망 응답의 권장 요금(suggestedFare)이 자동 반영됩니다.</p>';
    }

    // 액션 버튼
    html += '<div class="sheet-actions">';
    if (!cancelled && !done) {
      var next = B.nextStatus(call.status);
      if (next) {
        var label;
        if (next === 'assigned') label = '[테스트] 기사 배정 · 기사 접수 처리';
        else if (next === 'done') label = '[테스트] 운행 완료 처리 (+' + B.num(cfg.earnPoints) + 'P 적립)';
        else if (next === 'driving') label = '[테스트] 다음 단계 진행 · 이동 시작';
        else label = '[테스트] 다음 단계 진행 · ' + B.STATUS_STEP_NAME[next];
        html += '<button type="button" class="btn gold big" data-call-act="advance">' + B.esc(label) + '</button>';
      }
      if (call.status === 'assigned' || call.status === 'driving') {
        html += '<button type="button" class="btn ghost block" data-call-act="driverCancel">⚠️ [테스트] 기사 취소 발생 → 자동 재등록</button>';
      }
    }
    if (done) {
      html += '<button type="button" class="btn primary big" data-call-act="close">확인 · 닫기</button>';
    }
    html += '<div class="row2">' +
      '<button type="button" class="btn ghost" data-call-act="copy">📋 접수문 복사</button>' +
      '<button type="button" class="btn ghost" data-call-act="payload">🧾 JSON ' + (state.showPayload ? '숨기기' : '보기') + '</button>' +
      '</div>';
    if (cfg.contactPhone) {
      html += '<a class="btn ghost block" href="tel:' + B.esc(B.onlyDigits(cfg.contactPhone)) + '" style="text-decoration:none">📞 관리자 문의 ' + B.esc(cfg.contactPhone) + '</a>';
    } else {
      html += '<div class="fineprint" style="text-align:center">📞 전화 연결 문의번호는 관리자 설정에서 등록할 수 있습니다.</div>';
    }
    if (!cancelled && !done) {
      html += '<button type="button" class="btn danger block" data-call-act="cancel">호출 취소' + (call.pointsUsed > 0 && !call.pointsRefunded ? ' (포인트 ' + B.won(call.pointsUsed) + ' 환급)' : '') + '</button>';
    }
    html += '</div>';

    if (state.showPayload) {
      var payloadObj = {};
      chs.forEach(function (ch) {
        payloadObj[ch] = (call.payloads && call.payloads[ch]) ? call.payloads[ch] : B.buildChannelPayload(call, ch, cfg);
      });
      html += '<div class="section-label">로지·콜마너 전송 페이로드 (JSON)</div>' +
        '<div class="sheet-btns-sm"><button type="button" class="btn ghost" data-call-act="copyPayload">전체 JSON 복사</button></div>' +
        '<pre class="payload-box" id="payloadPre">' + B.esc(JSON.stringify(payloadObj, null, 2)) + '</pre>';
    }

    html += '<div class="fineprint" style="margin:10px 2px 0">바로안심 대리는 호출·배차 요청을 제휴 배차망에 전달하는 중개 플랫폼입니다. 대리운전 보험 가입 및 사고 처리는 배정된 업체·기사 기준을 따릅니다. 차량 내 귀중품 확인·보험 증권 확인을 권장합니다.</div>';
    html += '<div style="height:14px"></div>';
    return html;
  }

  function renderCallSheet() {
    if (!state.openCallId) return;
    var call = findCall(state.openCallId);
    if (!call) { $('callSheet').hidden = true; return; }
    var cfg = B.loadConfig();
    var sig = JSON.stringify(call) + '|' + state.raisePendingAdd + '|' + state.raiseFinal + '|' + state.raiseMode + '|' + state.showPayload + '|' + cfg.earnPoints + '|' + cfg.contactPhone + '|' + JSON.stringify([cfg.logi.mode, cfg.callmanner.mode, cfg.logi.endpoint, cfg.callmanner.endpoint]);
    if (sig === state.callSheetSig && !$('callSheet').hidden) return;
    // 입력 중인 직접 입력값 보존
    var ci = $('raiseCustomInput');
    if (ci && document.activeElement === ci) state.raiseCustomVal = ci.value;
    state.callSheetSig = sig;
    $('callSheetBody').innerHTML = buildCallSheetHtml(call);
    var nci = $('raiseCustomInput');
    if (nci) {
      nci.addEventListener('input', function () { state.raiseCustomVal = nci.value; });
      nci.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); handleRaise('custom'); } });
    }
  }

  function handleRaise(act, val) {
    if (act === 'add') {
      var cur = (findCall(state.openCallId) || { fare: {} }).fare.finalFare || 0;
      state.raiseFinal = null;
      state.raisePendingAdd = Math.min(500000, state.raisePendingAdd + Number(val));
      if (cur + state.raisePendingAdd > 500000) state.raisePendingAdd = Math.max(0, 500000 - cur);
    } else if (act === 'reset') {
      state.raisePendingAdd = 0; state.raiseFinal = null; state.raiseCustomVal = '';
    } else if (act === 'mode') {
      state.raiseMode = val;
    } else if (act === 'custom') {
      var input = $('raiseCustomInput');
      var v = Math.floor(Number(input && input.value) || 0);
      if (!(v > 0)) { toast('금액을 숫자로 입력해 주세요.'); return; }
      var call0 = findCall(state.openCallId);
      var curFare = call0.fare.finalFare || 0;
      if (state.raiseMode === 'final') {
        var totalNow = state.raisePendingAdd > 0 ? curFare + state.raisePendingAdd : curFare;
        if (v <= totalNow) { toast('현재 예정 요금(' + B.won(totalNow) + ')보다 높은 금액을 입력해 주세요.'); return; }
        state.raiseFinal = v; state.raisePendingAdd = 0;
      } else {
        state.raiseFinal = null;
        state.raisePendingAdd = Math.min(500000 - curFare, state.raisePendingAdd + v);
      }
      state.raiseCustomVal = '';
    } else if (act === 'confirm') {
      var call = findCall(state.openCallId);
      if (!call) return;
      var curF = call.fare.finalFare || 0;
      var nextF = state.raiseFinal != null ? state.raiseFinal : curF + state.raisePendingAdd;
      var delta = nextF - curF;
      if (!(delta > 0)) { toast('먼저 올릴 금액을 선택하거나 입력해 주세요.'); return; }
      var payNext = call.pointsUsed > 0 ? ' · 포인트 ' + B.won(call.pointsUsed) + ' 차감 후 현장 결제 예상 ' + B.won(Math.max(0, nextF - call.pointsUsed)) : '';
      openConfirm({
        title: '요금을 올려 재접수할까요?',
        html: '<div class="dlg-amt">' + B.won(curF) + ' <span class="to">→ ' + B.won(nextF) + '</span> (+' + B.won(delta) + ')</div>' +
          '<p style="margin-top:8px">확인을 누르면 <b>위 최종 금액으로</b> 로지·콜마너에 변경된 요금이 재전송됩니다.' + B.esc(payNext) + '</p>' +
          '<p class="confirm-note">요금 인상은 여러 번 나누어 올릴 수 있으며, 인상 이력은 호출 내역과 관리자 화면에 기록됩니다.</p>',
        okText: '네, ' + B.won(nextF) + '으로 올리기', cancelText: '취소',
        onOk: function () { applyRaise(delta); }
      });
    }
    renderCallSheet();
  }

  function applyRaise(delta) {
    var calls = B.loadCalls();
    var t = null;
    for (var i = 0; i < calls.length; i++) { if (calls[i].id === state.openCallId) { t = calls[i]; break; } }
    if (!t) return;
    var res = B.raiseFare(t, { mode: 'add', value: delta }, 'user');
    if (!res.ok) { toast(res.message); return; }
    B.saveCalls(calls);
    state.raisePendingAdd = 0; state.raiseFinal = null; state.raiseCustomVal = '';
    state.callSheetSig = '';
    toast('요금을 ' + B.won(res.newFare) + '으로 올렸습니다. 로지·콜마너에 재전송합니다.');
    renderCallSheet();
    renderActiveCallCard();
    if (state.tab === 'history') renderHistory();
    resendToChannels(t.id, B.loadConfig(), true);
  }

  function advanceCall() {
    var calls = B.loadCalls();
    var users = B.loadUsers();
    var cfg = B.loadConfig();
    var t = null;
    for (var i = 0; i < calls.length; i++) { if (calls[i].id === state.openCallId) { t = calls[i]; break; } }
    if (!t) return;
    var next = B.nextStatus(t.status);
    if (!next) return;
    var res;
    if (next === 'assigned') res = B.assignDriver(t, users, cfg, 'user_test', {});
    else res = B.setCallStatus(t, next, users, cfg, 'user_test');
    if (!res.ok) { toast(res.message); return; }
    B.saveCalls(calls);
    B.saveUsers(users);
    var fresh = users[t.userPhone];
    if (fresh) state.user = fresh;
    state.callSheetSig = '';
    if (next === 'assigned') toast('🎉 기사님이 접수(배정)되었습니다!');
    else if (next === 'done') toast('운행 완료! ' + B.won(res.earned || 0) + ' 포인트가 자동 적립되었습니다.');
    else toast('다음 단계로 진행했습니다: ' + B.STATUS_STEP_NAME[next]);
    renderHeader(); refreshFareUI(); renderCallSheet(); renderActiveCallCard();
    if (state.tab === 'history') renderHistory();
    if (state.tab === 'points') renderPoints();
    if (next === 'assigned') checkNotifications();
  }

  function driverCallNotice() {
    openConfirm({
      title: '📞 기사님 전화 연결',
      html: '테스트 배정에는 기사님 전화번호가 없습니다.<br>실제 로지·콜마너 연동 후에는 배정된 기사님 번호로 바로 연결됩니다.',
      okText: '확인', hideCancel: true
    });
  }

  function driverCancelTest() {
    var call = findCall(state.openCallId); if (!call) return;
    if (!(call.status === 'assigned' || call.status === 'driving')) { toast('기사 배정 완료 또는 이동 중 상태에서만 [테스트] 기사 취소를 실행할 수 있습니다.'); return; }
    var calls = B.loadCalls(); var users = B.loadUsers(); var cfg = B.loadConfig();
    var t = null;
    for (var i = 0; i < calls.length; i++) { if (calls[i].id === call.id) { t = calls[i]; break; } }
    if (!t) return;
    var res = B.driverCancel(t, users, cfg, 'user_test', '테스트: 기사 사정으로 배차 취소');
    if (!res.ok) { toast(res.message); return; }
    B.saveCalls(calls); B.saveUsers(users);
    state.raisePendingAdd = 0; state.raiseFinal = null; state.raiseCustomVal = ''; state.callSheetSig = '';
    renderHeader(); renderCallSheet(); renderActiveCallCard();
    if (state.tab === 'history') renderHistory();
    toast('기사 취소 → 기존 경로·요금 그대로 자동 재등록 #' + res.reDispatchCount + '회');
    resendToChannels(t.id, cfg, true, 'redispatch');
    checkNotifications();
  }

  function cancelCall() {
    var call = findCall(state.openCallId);
    if (!call) return;
    var msg = '접수번호 <b>' + B.esc(call.id) + '</b> 호출을 취소할까요?' + (call.pointsUsed > 0 && !call.pointsRefunded ? '<br>사용한 포인트 <b>' + B.won(call.pointsUsed) + '</b>는 자동으로 전액 환급됩니다.' : '');
    openConfirm({
      title: '호출 취소', html: msg, okText: '호출 취소하기', cancelText: '돌아가기', danger: true,
      onOk: function () {
        var calls = B.loadCalls(); var users = B.loadUsers(); var cfg = B.loadConfig();
        var t = null;
        for (var i = 0; i < calls.length; i++) { if (calls[i].id === call.id) { t = calls[i]; break; } }
        if (!t) return;
        var res = B.setCallStatus(t, 'cancelled', users, cfg, 'user');
        if (!res.ok) { toast(res.message); return; }
        B.saveCalls(calls); B.saveUsers(users);
        var fresh = users[t.userPhone]; if (fresh) state.user = fresh;
        state.callSheetSig = '';
        toast('호출을 취소했습니다.' + (t.pointsUsed > 0 ? ' 포인트 ' + B.won(t.pointsUsed) + '가 환급되었습니다.' : ''));
        renderHeader(); refreshFareUI(); renderCallSheet(); renderActiveCallCard();
        if (state.tab === 'history') renderHistory();
        if (state.tab === 'points') renderPoints();
      }
    });
  }

  function copySummary() {
    var call = findCall(state.openCallId); if (!call) return;
    var cfg = B.loadConfig();
    var chs = channelsFor(call.channel, cfg);
    var text = chs.map(function (ch) { return B.buildSummaryText(call, ch); }).join('\n');
    copyText(text).then(function () { toast('접수문이 복사되었습니다. 로지·콜마너 프로그램에 붙여넣어 주세요.'); });
  }
  function copyPayloads() {
    var call = findCall(state.openCallId); if (!call) return;
    var cfg = B.loadConfig();
    var chs = channelsFor(call.channel, cfg);
    var payloadObj = {};
    chs.forEach(function (ch) { payloadObj[ch] = (call.payloads && call.payloads[ch]) ? call.payloads[ch] : B.buildChannelPayload(call, ch, cfg); });
    copyText(JSON.stringify(payloadObj, null, 2)).then(function () { toast('JSON 페이로드가 복사되었습니다.'); });
  }

  /* ============================ 이벤트 바인딩 ============================ */
  function bindApp() {
    // 하단 탭
    document.querySelectorAll('.nav-btn').forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
    });
    $('hdrPoints').addEventListener('click', function () { switchTab('points'); });

    // 출발지
    $('pickupAddress').addEventListener('input', function () {
      state.draft.pickup.address = this.value;
      saveDraft();
    });
    $('pickupAddress').addEventListener('change', function () {
      state.draft.pickup.address = this.value.trim();
      saveDraft(); refreshFareUI({ resetManual: true });
    });
    $('pickupDetail').addEventListener('input', function () { state.draft.pickup.detail = this.value; saveDraft(); });
    $('btnMyLocation').addEventListener('click', function () { state.draft.autoLocated = true; locatePickup(false); });

    // 경유지
    $('btnAddVia').addEventListener('click', function () {
      state.draft.vias.push({ address: '', lat: null, lng: null });
      renderViaList(); refreshFareUI({ resetManual: true });
      var inputs = $('viaList').querySelectorAll('.via-addr');
      if (inputs.length) inputs[inputs.length - 1].focus();
    });
    $('viaList').addEventListener('input', function (e) {
      var t = e.target;
      if (!t || !t.getAttribute) return;
      var idx = t.getAttribute('data-via');
      if (idx == null) return;
      state.draft.vias[Number(idx)].address = t.value;
      saveDraft();
    });
    $('viaList').addEventListener('change', function (e) {
      var t = e.target;
      if (!t || !t.getAttribute) return;
      var idx = t.getAttribute('data-via');
      if (idx == null) return;
      state.draft.vias[Number(idx)].address = t.value.trim();
      saveDraft(); refreshFareUI({ resetManual: true });
    });
    $('viaList').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var v = state.draft.vias;
      if (b.hasAttribute('data-via-del')) {
        v.splice(Number(b.getAttribute('data-via-del')), 1);
      } else if (b.hasAttribute('data-via-up')) {
        var i = Number(b.getAttribute('data-via-up'));
        if (i > 0) { var tmp = v[i - 1]; v[i - 1] = v[i]; v[i] = tmp; }
      } else if (b.hasAttribute('data-via-down')) {
        var j = Number(b.getAttribute('data-via-down'));
        if (j < v.length - 1) { var t2 = v[j + 1]; v[j + 1] = v[j]; v[j] = t2; }
      } else return;
      saveDraft(); renderViaList(); refreshFareUI({ resetManual: true });
    });

    // 도착지
    $('destAddress').addEventListener('input', function () {
      state.draft.dest.address = this.value;
      state.draft.dest.queriedAddress = '';
      saveDraft();
      scheduleDestGeocode();
    });
    $('destAddress').addEventListener('change', function () {
      state.draft.dest.address = this.value.trim();
      saveDraft(); scheduleDestGeocode();
    });
    $('btnHome').addEventListener('click', function () {
      var home = state.user.home || {};
      if (home.address) {
        setDestination(home.address + (home.detail ? ' (' + home.detail + ')' : ''), null, null);
        toast('🏠 우리집을 도착지로 입력했어요.');
      } else {
        openHomeModal('dest');
      }
    });
    $('favChips').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var favs = state.user.favorites || [];
      if (b.hasAttribute('data-fav-dest')) {
        var id = b.getAttribute('data-fav-dest');
        var f = favs.filter(function (x) { return x.id === id; })[0];
        if (f) { setDestination(f.address, null, null); toast('⭐ ' + f.name + '을(를) 도착지로 입력했어요.'); }
      } else if (b.hasAttribute('data-fav-via')) {
        var id2 = b.getAttribute('data-fav-via');
        var f2 = favs.filter(function (x) { return x.id === id2; })[0];
        if (f2) {
          state.draft.vias.push({ address: f2.address, lat: null, lng: null });
          saveDraft(); renderViaList(); refreshFareUI({ resetManual: true });
          toast('⭐ ' + f2.name + '을(를) 경유지 ' + state.draft.vias.length + '로 추가했어요.');
        }
      }
    });
    $('recentChips').addEventListener('click', function (e) {
      var b = e.target.closest('[data-recent]'); if (!b) return;
      setDestination(b.getAttribute('data-recent'), null, null);
    });
    $('btnManageFav').addEventListener('click', openFavModal);

    // 차량 옵션
    $('gearSeg').addEventListener('click', function (e) {
      var b = e.target.closest('[data-gear]'); if (!b) return;
      state.draft.gear = b.getAttribute('data-gear'); saveDraft(); syncInputsFromDraft();
    });
    $('carTypeChips').addEventListener('click', function (e) {
      var b = e.target.closest('[data-type]'); if (!b) return;
      state.draft.carType = b.getAttribute('data-type'); saveDraft(); syncInputsFromDraft();
    });
    $('memoInput').addEventListener('input', function () { state.draft.memo = this.value; saveDraft(); });
    $('memoChips').addEventListener('click', function (e) {
      var b = e.target.closest('[data-memo]'); if (!b) return;
      var m = b.getAttribute('data-memo');
      state.draft.memo = state.draft.memo === m ? '' : m;
      $('memoInput').value = state.draft.memo;
      saveDraft();
    });

    // 채널
    $('channelOptions').addEventListener('change', function (e) {
      var t = e.target;
      if (!t || t.type !== 'radio' || !t.getAttribute('data-channel')) return;
      state.draft.channel = t.getAttribute('data-channel');
      state.draft.fareSource = 'auto';
      refreshFareUI({ resetManual: true });
    });

    // 요금 비교 카드(동시 접수 시 높은/낮은 금액 선택)
    $('fareCompare').addEventListener('click', function (e) {
      var b = e.target.closest('[data-both]'); if (!b) return;
      state.draft.bothChoice = b.getAttribute('data-both');
      refreshFareUI({ resetManual: true });
    });
    // 호출 요금 직접 수정
    $('fareInput').addEventListener('input', function () {
      var v = Math.max(0, Math.floor(Number(this.value) || 0));
      state.draft.fare = v;
      state.draft.fareSource = 'manual';
      refreshFareUI();
    });
    $('fareInput').addEventListener('blur', function () {
      // 직접 수정하지 않은 자동값과 같아지면 자동으로 되돌림
      var auto = autoFareFor(contextFares(), state.draft.channel, state.draft.bothChoice);
      if (Number(this.value) === auto.value) { state.draft.fareSource = 'auto'; refreshFareUI(); }
    });
    $('fareBreakdown').addEventListener('click', function (e) {
      if (e.target && e.target.id === 'btnResetFare') refreshFareUI({ resetManual: true });
    });

    // 포인트 사용 (누적 합산)
    $('pointPresets').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b || b.disabled) return;
      if (b.hasAttribute('data-add')) addPoints(Number(b.getAttribute('data-add')));
      else if (b.getAttribute('data-act') === 'all') useAllPoints();
      else if (b.getAttribute('data-act') === 'reset') resetPoints();
    });
    $('btnPointCustom').addEventListener('click', addCustomPoints);
    $('pointCustomInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addCustomPoints(); } });

    // 호출
    $('btnCall').addEventListener('click', submitCall);
    $('activeCallCard').addEventListener('click', function () { if (state.openCallId) { $('callSheet').hidden = false; renderCallSheet(); } else  { var act = null; var cs = B.loadCalls().filter(function (c) { return c.userPhone === state.user.phone && c.status !== 'done' && c.status !== 'cancelled'; }); if (cs.length) openCallSheet(cs[cs.length - 1].id); } });

    // 내역 클릭 → 상세
    $('tab-history').addEventListener('click', function (e) {
      var b = e.target.closest('[data-open-call]'); if (!b) return;
      openCallSheet(b.getAttribute('data-open-call'));
    });

    // 내 정보 액션
    $('tab-me').addEventListener('click', function (e) {
      var b = e.target.closest('[data-me]'); if (!b) return;
      var act = b.getAttribute('data-me');
      if (act === 'home') openHomeModal('me');
      else if (act === 'install') installAppFlow();
      else if (act === 'fav') openFavModal();
      else if (act === 'pin') openPinDialog();
      else if (act === 'notify') ensureNotifyPermission();
      else if (act === 'logout') logout();
      else if (act === 'delete') confirmDeleteAccount();
    });

    // 호출 시트
    $('callSheetClose').addEventListener('click', function () { $('callSheet').hidden = true; state.openCallId = null; });
    $('callSheet').addEventListener('click', function (e) { if (e.target === $('callSheet')) { $('callSheet').hidden = true; state.openCallId = null; } });
    $('callSheetBody').addEventListener('click', function (e) {
      var t = e.target;
      // 요금 올리기
      var rb = t.closest('[data-raise-add]');
      if (rb) { handleRaise('add', rb.getAttribute('data-raise-add')); return; }
      var rm = t.closest('[data-raise-mode]');
      if (rm) { handleRaise('mode', rm.getAttribute('data-raise-mode')); return; }
      var ra = t.closest('[data-raise-act]');
      if (ra) { handleRaise(ra.getAttribute('data-raise-act')); return; }
      var cb = t.closest('[data-call-act]');
      if (!cb) return;
      var act = cb.getAttribute('data-call-act');
      if (act === 'advance') advanceCall();
      else if (act === 'cancel') cancelCall();
      else if (act === 'driverCancel') driverCancelTest();
      else if (act === 'driverCall') driverCallNotice();
      else if (act === 'copy') copySummary();
      else if (act === 'payload') { state.showPayload = !state.showPayload; renderCallSheet(); }
      else if (act === 'copyPayload') copyPayloads();
      else if (act === 'close') { $('callSheet').hidden = true; state.openCallId = null; }
    });

    // 자주 가는 곳 모달
    $('favModalClose').addEventListener('click', closeFavModal);
    $('favModal').addEventListener('click', function (e) { if (e.target === $('favModal')) closeFavModal(); });
    $('favModalBody').addEventListener('click', function (e) {
      var b = e.target.closest('[data-fav-act]'); if (!b) return;
      handleFavAction(b.getAttribute('data-fav-act'), b.getAttribute('data-id'));
    });

    // 우리집 모달
    $('homeModalClose').addEventListener('click', closeHomeModal);
    $('homeModal').addEventListener('click', function (e) { if (e.target === $('homeModal')) closeHomeModal(); });
    $('homeModalBody').addEventListener('click', function (e) {
      var t = e.target;
      if (t.id === 'btnHomeSave') saveHome();
      else if (t.id === 'btnHomeDelete') {
        openConfirm({
          title: '우리집 주소 삭제', html: '등록된 우리집 주소를 삭제할까요?', okText: '삭제', danger: true,
          onOk: deleteHome
        });
      }
    });

    // 확인 대화상자
    $('dlgCancel').addEventListener('click', closeConfirm);

    // 알림 배너
    $('notifClose').addEventListener('click', function () { $('notifBanner').hidden = true; });
    $('notifActions').addEventListener('click', function (e) {
      var b = e.target.closest('[data-notif-act]'); if (!b) return;
      var act = b.getAttribute('data-notif-act');
      if (act === 'view') {
        $('notifBanner').hidden = true;
        if (state.notifCallId) openCallSheet(state.notifCallId);
      } else if (act === 'call') {
        driverCallNotice();
      }
    });
    $('dlgOk').addEventListener('click', function () {
      var cb = state.confirmCb;
      $('dialogModal').hidden = true;
      state.confirmCb = null;
      if (cb) cb();
    });

    // 다른 탭(관리자)에서 바뀐 데이터 반영
    window.addEventListener('storage', function () { pollTick(); });

    // 홈 화면 설치(PWA) 배너·이벤트
    bindInstall();
  }

  /* ============================ 포인트 동작 ============================ */
  function addPoints(delta) {
    var d = state.draft;
    var balance = state.user.points || 0;
    var max = Math.min(balance, d.fare || 0);
    if (max <= 0) { toast('사용할 수 있는 포인트가 없습니다.'); return; }
    var cur = Math.min(d.pointsUsed || 0, max);
    var next = cur + delta;
    var clamped = false;
    if (next > max) { next = max; clamped = true; }
    d.pointsUsed = next;
    refreshFareUI();
    if (clamped) toast('사용 가능 한도(' + B.won(max) + ')까지 적용했어요.');
  }

  function useAllPoints() {
    var d = state.draft;
    var max = Math.min(state.user.points || 0, d.fare || 0);
    if (max <= 0) { toast('사용할 수 있는 포인트가 없습니다.'); return; }
    d.pointsUsed = max;
    refreshFareUI();
  }

  function resetPoints() {
    state.draft.pointsUsed = 0;
    refreshFareUI();
  }

  function addCustomPoints() {
    var d = state.draft;
    var input = $('pointCustomInput');
    var v = Math.floor(Number(input.value) || 0);
    var balance = state.user.points || 0;
    var used = Math.min(d.pointsUsed || 0, balance, d.fare || 0);
    var remainBalance = Math.max(0, balance - used);
    var remainFare = Math.max(0, (d.fare || 0) - used);
    if (!(v > 0)) { toast('사용할 포인트 금액을 숫자로 입력해 주세요.'); return; }
    if (v % 1000 !== 0 && v !== remainBalance) { toast('직접 입력은 1,000원 단위로 입력해 주세요. (남은 보유 포인트 ' + B.won(remainBalance) + ' 전액은 그대로 입력 가능)'); return; }
    if (v > remainBalance) { toast('보유 포인트(' + B.won(balance) + ')를 넘을 수 없어요. 남은 사용 가능 ' + B.won(remainBalance)); return; }
    if (v > remainFare) { toast('호출 요금을 넘는 포인트는 사용할 수 없어요. (남은 ' + B.won(remainFare) + ')'); return; }
    d.pointsUsed = used + v;
    input.value = '';
    refreshFareUI();
    toast(B.won(v) + ' 포인트를 추가로 사용합니다. (누적 ' + B.won(d.pointsUsed) + ')');
  }

  /* ============================ 계정 동작 ============================ */
  function openPinDialog() {
    var hasPin = state.user.pin != null && state.user.pin !== '';
    openConfirm({
      title: '🔑 간편 비밀번호 변경',
      html: (hasPin
          ? '<label class="field" style="margin-top:0"><span>현재 간편 비밀번호</span><input id="pinCur" class="input" type="password" inputmode="numeric" maxlength="6" placeholder="현재 4~6자리"></label>'
          : '<p class="fineprint" style="margin-top:0">우리동네 모아 연동 로그인 계정(비밀번호 없음)입니다. 대리 앱에서도 간편 비밀번호로 로그인하려면 새 비밀번호를 정해 주세요.</p>') +
        '<label class="field"><span>새 간편 비밀번호 (4~6자리)</span><input id="pinNew" class="input" type="password" inputmode="numeric" maxlength="6" placeholder="새 숫자 4~6자리"></label>' +
        '<label class="field"><span>새 간편 비밀번호 확인</span><input id="pinNew2" class="input" type="password" inputmode="numeric" maxlength="6" placeholder="한 번 더 입력"></label>' +
        '<div class="form-error" id="pinErr" hidden></div>',
      okText: '변경하기', cancelText: '취소',
      onOk: function () {
        var cur = ($('pinCur') ? $('pinCur').value : ''), n1 = $('pinNew').value, n2 = $('pinNew2').value;
        var err = '';
        if (hasPin && String(state.user.pin) !== String(cur)) err = '현재 간편 비밀번호가 맞지 않습니다.';
        else if (!/^\d{4,6}$/.test(n1)) err = '새 간편 비밀번호는 숫자 4~6자리로 정해 주세요.';
        else if (n1 !== n2) err = '새 간편 비밀번호가 서로 다릅니다.';
        if (err) {
          // 오류가 있으면 다시 열어 오류 표시
          var keep = { h: $('dlgBody').innerHTML };
          openConfirm({
            title: '🔑 간편 비밀번호 변경',
            html: keep.h.replace('id="pinErr" hidden></div>', 'id="pinErr">' + B.esc(err) + '</div>'),
            okText: '다시 변경하기', cancelText: '취소',
            onOk: function () { toast('다시 [간편 비밀번호 변경]에서 시도해 주세요.'); }
          });
          var e1 = $('pinErr'); if (e1) e1.hidden = false;
          return;
        }
        refreshUser(function (u) { u.pin = n1; });
        toast('간편 비밀번호가 변경되었습니다.');
      }
    });
    ['pinCur', 'pinNew', 'pinNew2'].forEach(function (id) {
      var el = $(id); if (el) el.addEventListener('input', function () { this.value = B.onlyDigits(this.value).slice(0, 6); });
    });
  }

  function logout() {
    openConfirm({
      title: '로그아웃', html: '이 기기에서 로그아웃할까요?<br>입력한 주소와 초안은 남아 있고, 다시 로그인하면 이어서 사용할 수 있습니다.', okText: '로그아웃', cancelText: '취소',
      onOk: function () {
        setMoaManualLogout(true); /* 모아에 로그인돼 있어도 바로 자동 로그인으로 튕기지 않게 */
        B.clearSession();
        showLogin();
        toast('로그아웃되었습니다.');
      }
    });
  }

  function confirmDeleteAccount() {
    var u = state.user;
    openConfirm({
      title: '🗑️ 회원 탈퇴 및 데이터 삭제',
      html: '<b>' + B.esc(u.name) + ' (' + B.esc(u.phone) + ')</b> 계정과 이 기기에 저장된 데이터를 삭제합니다.<br>' +
        '<span style="display:block;margin-top:6px">삭제 항목: 이름·휴대폰 번호·간편 비밀번호·우리집 주소·자주 가는 곳·보유 포인트 및 포인트 내역·호출/이용 내역·위치 좌표</span>' +
        '<span style="display:block;margin-top:6px">삭제 후에는 되돌릴 수 없습니다. 자세한 내용은 <a href="./account-delete.html" target="_blank">회원탈퇴 및 데이터 삭제 안내</a>에서 확인할 수 있습니다.</span>',
      okText: '탈퇴 · 모든 데이터 삭제', cancelText: '취소', danger: true,
      onOk: function () {
        var users = B.loadUsers();
        delete users[u.phone];
        B.saveUsers(users);
        var calls = B.loadCalls().filter(function (c) { return c.userPhone !== u.phone; });
        B.saveCalls(calls);
        try { localStorage.removeItem('baro_ansim_draft_' + u.phone); } catch (e) {}
        setMoaManualLogout(true);
        B.clearSession();
        showLogin();
        toast('회원 탈퇴가 완료되었습니다. 모든 데이터가 삭제되었습니다.');
      }
    });
  }

  /* ============================ 알림 (기사 배정 · 기사 취소 자동 재등록) ============================ */
  function seenKey() { return 'baro_ansim_notif_seen_' + (state.user ? state.user.phone : 'none'); }

  function markAllNotificationsSeen() {
    var calls = B.loadCalls().filter(function (c) { return c.userPhone === state.user.phone && Array.isArray(c.notifications); });
    var seen = B.readJSON(seenKey(), {});
    calls.forEach(function (c) { c.notifications.forEach(function (n) { seen[n.id] = true; }); });
    B.writeJSON(seenKey(), seen);
  }

  function browserNotify(n) {
    try {
      if (!('Notification' in window)) return;
      if (Notification.permission === 'granted') {
        new Notification(n.title, { body: n.body, tag: n.id, icon: './icons/icon-192.png' });
      }
    } catch (e) {}
  }

  function ensureNotifyPermission() {
    try {
      if (!('Notification' in window)) { toast('이 브라우저는 알림을 지원하지 않아 인앱 배너와 진동으로 알려드립니다.', 3200); return; }
      if (Notification.permission === 'granted') { toast('🔔 알림이 이미 허용되어 있습니다.'); return; }
      if (Notification.permission === 'denied') { toast('브라우저 설정에서 알림을 허용해야 합니다. 허용 전까지는 인앱 배너·진동으로 알려드립니다.', 3400); return; }
      Notification.requestPermission().then(function (p) {
        toast(p === 'granted' ? '🔔 알림이 허용되었습니다. 기사 배정·취소 때 알려드릴게요.' : '알림이 허용되지 않았습니다. 인앱 배너와 진동으로 알려드립니다.');
      }).catch(function () {});
    } catch (e) { toast('알림 권한을 요청할 수 없습니다. 인앱 배너로 알려드립니다.'); }
  }

  function showNotifBanner(call, n) {
    $('notifIco').textContent = n.type === 'assigned' ? '🎉' : '⚠️';
    $('notifTitle').textContent = String(n.title || '').replace(/^[^가-힣A-Za-z0-9]+/, '');
    $('notifBody').textContent = n.body + ' · ' + B.fmtTime(n.at);
    var acts = '';
    if (n.type === 'assigned' && call.driver) {
      if (call.driver.phone) acts += '<a class="btn gold" href="tel:' + B.esc(B.onlyDigits(call.driver.phone)) + '">📞 전화 연결</a>';
      else acts += '<button type="button" class="btn gold" data-notif-act="call">📞 전화 연결</button>';
    }
    acts += '<button type="button" class="btn ghost" data-notif-act="view">호출 보기</button>';
    $('notifActions').innerHTML = acts;
    state.notifCallId = call.id;
    $('notifBanner').hidden = false;
    try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) {}
    clearTimeout(showNotifBanner._t);
    showNotifBanner._t = setTimeout(function () { $('notifBanner').hidden = true; }, 16000);
  }

  function checkNotifications() {
    if (!state.user) return;
    var calls = B.loadCalls().filter(function (c) { return c.userPhone === state.user.phone && Array.isArray(c.notifications); });
    var seen = B.readJSON(seenKey(), {});
    var pending = [];
    calls.forEach(function (c) {
      c.notifications.forEach(function (n) { if (!seen[n.id]) pending.push({ call: c, n: n }); });
    });
    if (!pending.length) return;
    pending.sort(function (a, b) { return new Date(a.n.at) - new Date(b.n.at); });
    pending.forEach(function (p) { seen[p.n.id] = true; });
    B.writeJSON(seenKey(), seen);
    pending.forEach(function (p) { browserNotify(p.n); });
    var last = pending[pending.length - 1];
    showNotifBanner(last.call, last.n);
  }

  /* ============================ 폴링 ============================ */
  function pollTick() {
    if (!state.user) return;
    var users = B.loadUsers();
    var u = findUserByPhone(users, state.user.phone);
    if (!u) { showLogin(); return; }
    var changed = JSON.stringify(u) !== JSON.stringify(state.user);
    if (changed) {
      state.user = u;
      renderHeader();
      if (state.tab === 'points') renderPoints();
      if (state.tab === 'history') renderHistory();
      if (state.tab === 'me') renderMe();
      if (state.tab === 'call') refreshFareUI();
    }
    var cfgNow = JSON.stringify(B.loadConfig());
    if (cfgNow !== state.cfgSig) {
      if (state.tab === 'call') refreshFareUI();
      if (state.openCallId && !$('callSheet').hidden) { state.callSheetSig = ''; renderCallSheet(); }
    }
    if (state.openCallId && !$('callSheet').hidden) renderCallSheet();
    if (state.tab === 'call') renderActiveCallCard();
    checkNotifications();
  }

  function startPolling() {
    setInterval(function () {
      try { pollTick(); } catch (e) {}
    }, 1800);
  }

  /* ============================ 홈 화면 설치 (PWA) ============================ */
  /* 앱을 열면 호출 탭 맨 위에 바로 보이는 홈 화면 설치 배너.
     - beforeinstallprompt 를 잡아 두었다가 [설치 ›] 클릭 시 네이티브 설치 프롬프트를 띄운다.
     - appinstalled 또는 standalone(홈 화면 아이콘 실행) 이면 배너를 자동으로 숨긴다.
     - 카톡·피클·네이버 등 인앱 브라우저에서는 설치가 막혀 있어 [🚀 크롬으로 열기](intent://) 로 유도한다.
     - 모든 경로는 상대경로(location 기준)라 /wooridongne-moa/daeri/ 같은 하위 경로에서도 동작한다. */
  var INSTALL_HIDE_KEY = 'baro_ansim_install_hide';
  var INSTALL_DONE_KEY = 'baro_ansim_install_done';
  var deferredInstall = null;

  function isStandaloneMode() {
    try {
      if (window.matchMedia) {
        if (window.matchMedia('(display-mode: standalone)').matches) return true;
        if (window.matchMedia('(display-mode: fullscreen)').matches) return true;
        if (window.matchMedia('(display-mode: minimal-ui)').matches) return true;
      }
    } catch (e) {}
    try { if (navigator.standalone === true) return true; } catch (e2) {}
    return false;
  }
  function isInstallDone() { try { return localStorage.getItem(INSTALL_DONE_KEY) === '1'; } catch (e) { return false; } }
  function markInstallDone() { try { localStorage.setItem(INSTALL_DONE_KEY, '1'); } catch (e) {} }
  function isInstallHidden() { try { return localStorage.getItem(INSTALL_HIDE_KEY) === '1'; } catch (e) { return false; } }
  function isAndroidDevice() { try { return /Android/i.test(navigator.userAgent || ''); } catch (e) { return false; } }
  function isIOSDevice() {
    try {
      var ua = navigator.userAgent || '';
      if (/iPhone|iPad|iPod/i.test(ua)) return true;
      if (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1) return true;
    } catch (e) {}
    return false;
  }
  function isInAppBrowser() {
    if (isStandaloneMode()) return false;
    var ua = ''; try { ua = navigator.userAgent || ''; } catch (e) {}
    /* 삼성 인터넷은 정상 PWA 설치가 되므로 인앱으로 보지 않는다 */
    if (/SamsungBrowser/i.test(ua)) return false;
    if (/KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line|DaumApps|band|Snapchat|MicroMessenger|WebView|;\s*wv\)|Pickle/i.test(ua)) return true;
    if (/Android/i.test(ua)) {
      var browserMode = true;
      try { browserMode = !!(window.matchMedia && window.matchMedia('(display-mode: browser)').matches); } catch (e2) {}
      if (browserMode && (/;\s*wv\b/i.test(ua) || !/Chrome\//i.test(ua))) return true;
    }
    return false;
  }
  function installUrl() {
    try { if (location.protocol === 'http:' || location.protocol === 'https:') return location.origin + location.pathname; } catch (e) {}
    return '';
  }
  function installChromeIntentHref() {
    var hostPath = '', scheme = 'https';
    try {
      if (location.protocol === 'http:' || location.protocol === 'https:') {
        hostPath = location.host + location.pathname;
        scheme = location.protocol.replace(':', '');
      }
    } catch (e) {}
    if (!hostPath) return '';
    return 'intent://' + hostPath + '#Intent;scheme=' + scheme + ';package=com.android.chrome;S.browser_fallback_url=' + encodeURIComponent(installUrl()) + ';end';
  }
  function installBannerHTML(sfx) {
    sfx = sfx || '';
    if (isStandaloneMode() || isInstallDone() || isInstallHidden()) return '';
    var inapp = isInAppBrowser();
    var ios = isIOSDevice();
    var android = isAndroidDevice();
    var sub, go;
    if (inapp && android) {
      sub = '카톡·피클 등 앱 안에서는 설치가 막혀요 · 크롬으로 열어 설치';
      go = '<a class="ib-go" id="btnInstallGo' + sfx + '" href="' + B.esc(installChromeIntentHref()) + '" rel="noopener">🚀 크롬으로 열기</a>';
    } else if (inapp && ios) {
      sub = 'Safari로 열어 공유 → 홈 화면에 추가로 설치하세요';
      go = '<button type="button" class="ib-go" id="btnInstallGo' + sfx + '">사용법 ›</button>';
    } else {
      sub = '홈 화면에 아이콘을 바로 추가해요';
      go = '<button type="button" class="ib-go" id="btnInstallGo' + sfx + '">설치 ›</button>';
    }
    return '<div class="install-banner" id="installBanner' + sfx + '" role="region" aria-label="홈 화면 앱 설치">' +
      '<span class="ib-ic"><img src="./icons/logo.png" alt="바로안심 대리 로고"></span>' +
      '<button type="button" class="ib-main" id="btnInstallBannerMain' + sfx + '" aria-label="홈 화면에 앱 설치 안내 열기">' +
        '<span class="ib-t">📲 홈 화면에 앱 설치</span>' +
        '<span class="ib-s">' + B.esc(sub) + '</span>' +
      '</button>' +
      go +
      '<button type="button" class="ib-x" id="btnInstallHide' + sfx + '" aria-label="설치 배너 닫기">✕</button>' +
      '</div>';
  }
  function renderInstallBanner() {
    /* 호출 탭(#installSlot)과 로그인 화면(#installSlotLogin) 두 곳에 같은 배너를 그린다.
       - 설치 완료(appinstalled/프롬프트 수락) · standalone 실행 · ✕ 닫기는 두 슬롯 모두 비워 동시에 숨긴다. */
    [['installSlot', ''], ['installSlotLogin', 'Login']].forEach(function (pair) {
      var slot = $(pair[0]);
      if (!slot) return;
      var html = installBannerHTML(pair[1]);
      if (slot.getAttribute('data-sig') === html) return;
      slot.setAttribute('data-sig', html);
      slot.innerHTML = html;
    });
  }
  function openInstallSheet() {
    var body = $('installSheetBody');
    if (!body) return;
    var inapp = isInAppBrowser();
    var ios = isIOSDevice();
    var h = '';
    if (inapp) {
      if (ios) {
        h += '<div class="card install-inapp-hero">' +
          '<div class="install-inapp-t">🍎 Safari로 열어서 설치하기</div>' +
          '<div class="install-inapp-s">카톡·피클 같은 앱 안 화면에서는 설치가 막혀 있어요. 오른쪽 위 <b>···</b> 메뉴 → <b>Safari로 열기</b>를 누르거나, 아래 버튼으로 주소를 복사해 Safari 주소창에 붙여넣으세요.</div>' +
          '<button type="button" class="btn gold block install-big" id="installCopyBtn">📋 주소 복사하기</button>' +
          '<div class="install-inapp-step">Safari로 열기 → <b>공유(□↑)</b> → <b>홈 화면에 추가</b> → 오른쪽 위 <b>추가</b></div>' +
          '</div>';
      } else {
        h += '<div class="card install-inapp-hero">' +
          '<div class="install-inapp-t">🚀 크롬으로 열면 한 번에 설치됩니다</div>' +
          '<a class="btn gold block install-big" id="installChromeBtn" href="' + B.esc(installChromeIntentHref()) + '" rel="noopener">🚀 크롬으로 열어서 설치하기</a>' +
          '<button type="button" class="btn ghost block install-copy" id="installCopyBtn">📋 주소 복사하기</button>' +
          '<div class="install-inapp-s">카톡·피클 같은 앱 안 화면에서는 설치가 막혀 있어요. 위 버튼을 눌러 크롬으로 연 뒤 [설치 ›]를 누르시면 됩니다.</div>' +
          '<div class="install-inapp-step">또는 오른쪽 위 <b>⋮</b>(···) 메뉴 → <b>다른 브라우저로 열기</b> 로도 크롬에서 열 수 있어요.</div>' +
          '</div>';
      }
    }
    h += '<div class="card install-hero">' +
      '<div class="install-hero-t">📲 폰 홈 화면에 바로 설치</div>' +
      '<div class="install-hero-s">한 번 설치하면 홈 화면의 <b>공식 아이콘</b>을 눌러 앱처럼 열립니다. 설치가 끝나면 이 안내와 [설치] 버튼은 자동으로 사라집니다.</div>' +
      '</div>' +
      '<div class="card"><div class="install-step-t">🍎 아이폰 (Safari)</div>' +
      '<ol class="install-ol"><li>Safari에서 앱 주소를 열고 아래 <b>공유 버튼(□↑)</b>을 누릅니다.</li><li>목록에서 <b>‘홈 화면에 추가’</b>를 누릅니다.</li><li>오른쪽 위 <b>‘추가’</b>를 누르면 홈 화면에 앱 아이콘이 생깁니다.</li></ol></div>' +
      '<div class="card"><div class="install-step-t">🤖 안드로이드 (크롬 · 삼성 인터넷)</div>' +
      '<ol class="install-ol"><li>앱 주소를 크롬·삼성 인터넷에서 엽니다.</li><li>상단의 <b>[설치 ›]</b> 버튼을 누르거나, 오른쪽 위 <b>⋮</b> 메뉴 → <b>홈 화면에 추가</b> 또는 <b>앱 설치</b>를 누릅니다.</li><li>이름을 확인하고 <b>설치(추가)</b>를 누르면 홈 화면에 아이콘이 생깁니다.</li></ol></div>' +
      '<p class="fineprint">※ 설치 프롬프트가 바로 뜨지 않으면 주소를 크롬으로 다시 열거나, 위의 수동 방법(⋮ → 홈 화면에 추가)을 이용해 주세요.</p>' +
      '<div style="height:16px"></div>';
    body.innerHTML = h;
    $('installSheet').hidden = false;
  }
  function closeInstallSheet() { $('installSheet').hidden = true; }
  function installAppFlow() {
    if (isStandaloneMode()) { renderInstallBanner(); return; }
    if (isInAppBrowser()) { openInstallSheet(); return; }
    if (deferredInstall) {
      var dp = deferredInstall;
      deferredInstall = null;
      try {
        dp.prompt();
        if (dp.userChoice && typeof dp.userChoice.then === 'function') {
          dp.userChoice.then(function (res) {
            if (res && res.outcome === 'accepted') {
              markInstallDone();
              renderInstallBanner();
              toast('홈 화면에 설치되었습니다! 앱 아이콘으로 실행해 주세요.');
            } else {
              toast('설치를 취소했습니다. 언제든 다시 설치할 수 있습니다');
            }
          }, function () {});
        }
      } catch (e) { openInstallSheet(); }
      return;
    }
    openInstallSheet();
  }
  function bindInstall() {
    window.addEventListener('beforeinstallprompt', function (e) {
      try { e.preventDefault(); } catch (err) {}
      deferredInstall = e;
    });
    window.addEventListener('appinstalled', function () {
      markInstallDone();
      deferredInstall = null;
      renderInstallBanner();
      toast('홈 화면에 설치되었습니다! 앱 아이콘으로 실행해 주세요.');
    });
    try {
      if (window.matchMedia) {
        ['(display-mode: standalone)', '(display-mode: fullscreen)', '(display-mode: minimal-ui)'].forEach(function (q) {
          var mq = window.matchMedia(q);
          if (!mq) return;
          if (mq.addEventListener) mq.addEventListener('change', renderInstallBanner);
          else if (mq.addListener) mq.addListener(renderInstallBanner);
        });
      }
    } catch (e) {}
    ['installSlot', 'installSlotLogin'].forEach(function (id) {
      var slot = $(id);
      if (!slot) return;
      slot.addEventListener('click', function (e) {
        var t = e.target;
        if (!t || !t.closest) return;
        if (t.closest('[id^="btnInstallHide"]')) {
          try { localStorage.setItem(INSTALL_HIDE_KEY, '1'); } catch (err) {}
          renderInstallBanner();
          return;
        }
        if (t.closest('[id^="btnInstallGo"]') || t.closest('[id^="btnInstallBannerMain"]')) {
          var go = t.closest('[id^="btnInstallGo"]');
          if (go && go.tagName === 'A') return; /* 인앱 안드로이드의 🚀 크롬으로 열기 링크는 기본 이동 */
          installAppFlow();
        }
      });
    });
    if ($('installSheetClose')) $('installSheetClose').addEventListener('click', closeInstallSheet);
    if ($('installSheet')) $('installSheet').addEventListener('click', function (e) { if (e.target === $('installSheet')) closeInstallSheet(); });
    if ($('installSheetBody')) $('installSheetBody').addEventListener('click', function (e) {
      var t = e.target;
      if (t && t.closest && t.closest('#installCopyBtn')) {
        var u = installUrl();
        if (u) copyText(u).then(function () { toast('📋 주소를 복사했습니다 · 크롬 주소창에 붙여넣어 여세요'); });
      }
    });
  }

  /* ============================ 시작 ============================ */
  function boot() {
    bindLogin();
    bindApp();
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    }
    if (!restoreSession()) {
      if (!tryMoaAutoLogin()) {
        $('loginView').hidden = false;
        $('appView').hidden = true;
      }
    }
    renderInstallBanner();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
