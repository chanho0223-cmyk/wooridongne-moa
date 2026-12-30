/* 바로안심 대리 (BARO ANSIM) — 공용 모듈: 저장소·요금 계산·포인트·로지/콜마너 어댑터
   소비자 앱(index.html)과 관리자(/admin)가 같은 origin/localStorage 를 공유한다. */
(function (global) {
  'use strict';

  var KEYS = {
    users: 'baro_ansim_users',
    session: 'baro_ansim_session',
    calls: 'baro_ansim_calls',
    config: 'baro_ansim_config',
    adminAuth: 'baro_ansim_admin_auth'
  };

  var APP = {
    name: '바로안심 대리',
    en: 'BARO ANSIM',
    slogan: '버튼 한 번으로 바로, 밤길까지 안심',
    version: '1.1.0',
    demoPhone: '010-0000-0000',
    demoName: '홍길동',
    demoStartPoints: 3000
  };

  var CHANNEL_LABEL = { logi: '로지(Logi)', callmanner: '콜마너(CallManner)' };
  var CHANNEL_SHORT = { logi: '로지', callmanner: '콜마너' };
  var MODE_LABEL = { test: '제휴 배차망 연동', webhook: '중계 웹훅 API', manual: '수동 복사' };

  var STATUS_LABEL = {
    received: '접수 대기',
    sent: '배차 중',
    assigned: '기사 배정 완료',
    driving: '이동 중(운행 중)',
    done: '운행 완료',
    cancelled: '호출 취소'
  };
  function statusLabel(call) {
    if (!call) return '';
    var base = STATUS_LABEL[call.status] || call.status;
    if ((call.status === 'sent' || call.status === 'received') && (Number(call.reDispatchCount) || 0) > 0) {
      return base + ' (재등록 #' + call.reDispatchCount + '회)';
    }
    return base;
  }
  var STATUS_ORDER = ['received', 'sent', 'assigned', 'driving', 'done'];
  var STATUS_STEP_NAME = {
    received: '접수 등록',
    sent: '로지/콜마너 전송',
    assigned: '기사 배정',
    driving: '운행 중',
    done: '운행 완료'
  };

  function defaultChannel(kind) {
    if (kind === 'callmanner') {
      return {
        enabled: true, vendorCode: '', mode: 'test', endpoint: '',
        headerName: 'Authorization', authKey: '',
        fareMode: 'tier', baseFare: 20000, perKm: 1300, viaFee: 4000, nightPct: 15,
        nightFrom: '22:00', nightTo: '06:00',
        tiers: [
          { upToKm: 5, fare: 20000 },
          { upToKm: 10, fare: 23000 },
          { upToKm: 15, fare: 26000 },
          { upToKm: 20, fare: 29000 }
        ]
      };
    }
    return {
      enabled: true, vendorCode: '', mode: 'test', endpoint: '',
      headerName: 'Authorization', authKey: '',
      fareMode: 'tier', baseFare: 20000, perKm: 1500, viaFee: 5000, nightPct: 20,
      nightFrom: '22:00', nightTo: '06:00',
      tiers: [
        { upToKm: 5, fare: 20000 },
        { upToKm: 10, fare: 23000 },
        { upToKm: 15, fare: 26000 },
        { upToKm: 20, fare: 30000 }
      ]
    };
  }

  function defaultConfig() {
    return {
      adminPin: 'moaon1900',
      earnPoints: 1000,
      contactPhone: '',
      pointUnit: 1000,
      logi: defaultChannel('logi'),
      callmanner: defaultChannel('callmanner')
    };
  }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function mergeChannel(def, saved) {
    var out = clone(def);
    if (saved && typeof saved === 'object') {
      Object.keys(saved).forEach(function (k) {
        if (k === 'tiers') return;
        if (saved[k] !== undefined && saved[k] !== null) out[k] = saved[k];
      });
      if (Array.isArray(saved.tiers) && saved.tiers.length) {
        out.tiers = saved.tiers.map(function (t) {
          return { upToKm: Number(t.upToKm) || 0, fare: Number(t.fare) || 0 };
        }).sort(function (a, b) { return a.upToKm - b.upToKm; });
      }
    }
    return out;
  }

  function loadConfig() {
    var def = defaultConfig();
    try {
      var raw = localStorage.getItem(KEYS.config);
      if (!raw) return def;
      var saved = JSON.parse(raw) || {};
      var out = clone(def);
      ['adminPin', 'contactPhone'].forEach(function (k) {
        if (typeof saved[k] === 'string' && saved[k] !== '') out[k] = saved[k];
      });
      if (saved.earnPoints !== undefined && !isNaN(Number(saved.earnPoints))) out.earnPoints = Math.max(0, Math.round(Number(saved.earnPoints)));
      if (saved.pointUnit !== undefined && !isNaN(Number(saved.pointUnit))) out.pointUnit = Math.max(100, Math.round(Number(saved.pointUnit)));
      out.logi = mergeChannel(def.logi, saved.logi);
      out.callmanner = mergeChannel(def.callmanner, saved.callmanner);
      return out;
    } catch (e) { return def; }
  }

  function saveConfig(cfg) {
    try { localStorage.setItem(KEYS.config, JSON.stringify(cfg)); return true; } catch (e) { return false; }
  }

  function readJSON(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
  }

  function loadUsers() { return readJSON(KEYS.users, {}); }
  function saveUsers(users) { return writeJSON(KEYS.users, users); }
  function loadCalls() { var c = readJSON(KEYS.calls, []); return Array.isArray(c) ? c : []; }
  function saveCalls(calls) { return writeJSON(KEYS.calls, calls); }

  /* ---------- session ---------- */
  function getSession() {
    var s = null;
    try { s = JSON.parse(localStorage.getItem(KEYS.session) || 'null'); } catch (e) { s = null; }
    if (!s) {
      try { s = JSON.parse(sessionStorage.getItem(KEYS.session) || 'null'); } catch (e2) { s = null; }
    }
    return s;
  }
  function setSession(session) {
    clearSession();
    var raw = JSON.stringify(session);
    if (session && session.autoLogin) {
      localStorage.setItem(KEYS.session, raw);
    } else if (session) {
      sessionStorage.setItem(KEYS.session, raw);
    }
  }
  function clearSession() {
    try { localStorage.removeItem(KEYS.session); } catch (e) {}
    try { sessionStorage.removeItem(KEYS.session); } catch (e2) {}
  }

  /* ---------- formatting ---------- */
  function onlyDigits(s) { return String(s == null ? '' : s).replace(/[^0-9]/g, ''); }

  function formatPhone(value) {
    var d = onlyDigits(value).slice(0, 11);
    if (!d) return '';
    if (d.charAt(0) === '0' && d.charAt(1) === '2') {
      if (d.length <= 2) return d;
      if (d.length <= 5) return d.slice(0, 2) + '-' + d.slice(2);
      if (d.length <= 9) return d.slice(0, 2) + '-' + d.slice(2, 5) + '-' + d.slice(5);
      return d.slice(0, 2) + '-' + d.slice(2, 6) + '-' + d.slice(6, 10);
    }
    if (d.length <= 3) return d;
    if (d.length <= 7) return d.slice(0, 3) + '-' + d.slice(3);
    if (d.length <= 10) return d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
    return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
  }
  function canonicalPhone(value) { return formatPhone(value); }

  function won(n) {
    var v = Math.round(Number(n) || 0);
    return v.toLocaleString('ko-KR') + '원';
  }
  function num(n) { return (Math.round(Number(n) || 0)).toLocaleString('ko-KR'); }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function dateKey(d) {
    d = d || new Date();
    return '' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());
  }
  function fmtDateTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return pad2(d.getMonth() + 1) + '.' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function fmtFullDateTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.getFullYear() + '.' + pad2(d.getMonth() + 1) + '.' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function fmtTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function genReceiptNo(calls, when) {
    var d = when ? new Date(when) : new Date();
    var key = dateKey(d);
    var prefix = 'BA-' + key + '-';
    var max = 0;
    (calls || []).forEach(function (c) {
      if (c && typeof c.id === 'string' && c.id.indexOf(prefix) === 0) {
        var n = parseInt(c.id.slice(prefix.length), 10);
        if (!isNaN(n) && n > max) max = n;
      }
    });
    var next = String(max + 1);
    while (next.length < 4) next = '0' + next;
    return prefix + next;
  }

  /* ---------- geo / fare ---------- */
  function haversineKm(a, b) {
    if (!a || !b) return null;
    if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) return null;
    var R = 6371, toRad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * toRad, dLng = (b.lng - a.lng) * toRad;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }

  /* 출발지 → (경유지 좌표가 있는 곳) → 도착지 직선거리 합 × 1.3 (도로 우회 계수).
     도착지 좌표가 없으면 null (거리 미확인 → 기본 구간 요금). */
  function estimateDistanceKm(pickup, waypoints, destination) {
    if (!pickup || pickup.lat == null || pickup.lng == null) return null;
    if (!destination || destination.lat == null || destination.lng == null) return null;
    var pts = [pickup];
    (waypoints || []).forEach(function (w) {
      if (w && w.lat != null && w.lng != null) pts.push(w);
    });
    pts.push(destination);
    var sum = 0;
    for (var i = 1; i < pts.length; i++) {
      var d = haversineKm(pts[i - 1], pts[i]);
      if (d == null) return null;
      sum += d;
    }
    return Math.round(sum * 1.3 * 10) / 10;
  }

  function hmToMin(s, fallback) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(s || ''));
    if (!m) return fallback;
    return Number(m[1]) * 60 + Number(m[2]);
  }
  function isNightAt(chCfg, at) {
    var from = hmToMin(chCfg.nightFrom, 22 * 60), to = hmToMin(chCfg.nightTo, 6 * 60);
    var d = at ? new Date(at) : new Date();
    var cur = d.getHours() * 60 + d.getMinutes();
    if (from === to) return false;
    return from > to ? (cur >= from || cur < to) : (cur >= from && cur < to);
  }

  function round100(n) { return Math.round((Number(n) || 0) / 100) * 100; }

  /* 채널 하나의 요금 계산 결과(내역 포함) */
  function calcChannelFare(chCfg, input) {
    input = input || {};
    var viaCount = Math.max(0, Number(input.viaCount) || 0);
    var dist = input.distanceKm;
    var base = 0, tierLabel = '', kmExtra = 0;
    var perKm = Number(chCfg.perKm) || 0;
    var viaFee = Math.max(0, Number(chCfg.viaFee) || 0);

    if (dist == null || isNaN(dist)) {
      if (chCfg.fareMode === 'tier' && chCfg.tiers && chCfg.tiers.length) {
        base = Number(chCfg.tiers[0].fare) || 0;
        tierLabel = '기본 구간(거리 미확인 · ' + chCfg.tiers[0].upToKm + 'km 이내 기준)';
      } else {
        base = Number(chCfg.baseFare) || 0;
        tierLabel = '기본요금(거리 미확인)';
      }
    } else if (chCfg.fareMode === 'tier' && chCfg.tiers && chCfg.tiers.length) {
      var tiers = chCfg.tiers.slice().sort(function (a, b) { return a.upToKm - b.upToKm; });
      var found = null, prev = 0;
      for (var i = 0; i < tiers.length; i++) {
        if (dist <= tiers[i].upToKm) { found = tiers[i]; break; }
        prev = tiers[i].upToKm;
      }
      if (found) {
        base = Number(found.fare) || 0;
        tierLabel = (prev > 0 ? prev + '~' : '0~') + found.upToKm + 'km 구간';
      } else {
        var last = tiers[tiers.length - 1];
        kmExtra = Math.max(0, Math.ceil(dist - last.upToKm)) * perKm;
        base = (Number(last.fare) || 0) + kmExtra;
        tierLabel = last.upToKm + 'km 초과 (' + Math.max(0, Math.ceil(dist - last.upToKm)) + 'km × ' + won(perKm) + ')';
      }
    } else {
      base = (Number(chCfg.baseFare) || 0) + Math.max(0, Math.ceil(dist - 3)) * perKm;
      tierLabel = '기본요금 + 3km 초과 ' + Math.ceil(Math.max(0, dist - 3)) + 'km × ' + won(perKm);
    }

    var via = viaCount * viaFee;
    var nightRate = Math.max(0, Number(chCfg.nightPct) || 0);
    var nightApplied = isNightAt(chCfg, input.at);
    var night = nightApplied ? round100(base * nightRate / 100) : 0;
    var total = round100(base + via + night);

    return {
      base: base, kmExtra: kmExtra, via: via, viaCount: viaCount, viaFee: viaFee,
      night: night, nightPct: nightRate, nightApplied: nightApplied,
      total: total, tierLabel: tierLabel,
      distanceKm: (dist == null || isNaN(dist)) ? null : dist
    };
  }

  function computeChannelFares(cfg, input) {
    return {
      logi: calcChannelFare(cfg.logi, input),
      callmanner: calcChannelFare(cfg.callmanner, input),
      distanceKm: (input && input.distanceKm != null) ? input.distanceKm : null
    };
  }

  /* ---------- payload / summary ---------- */
  function routeText(call) {
    var parts = [];
    parts.push('출발: ' + (call.pickup && call.pickup.address ? call.pickup.address : '') +
      (call.pickup && call.pickup.detail ? ' (' + call.pickup.detail + ')' : ''));
    (call.waypoints || []).forEach(function (w, i) {
      if (w && w.address) parts.push('경유' + (i + 1) + ': ' + w.address);
    });
    parts.push('도착: ' + (call.destination && call.destination.address ? call.destination.address : ''));
    return parts.join(' → ');
  }

  function buildSummaryText(call, channel) {
    var f = call.fare || {};
    var inc = (f.finalFare || 0) - (f.originalFare || 0);
    var chName = channel ? CHANNEL_SHORT[channel] : (call.channel === 'both' ? '로지+콜마너' : CHANNEL_SHORT[call.channel]);
    var bits = [];
    bits.push('[바로안심 대리 · ' + chName + ' 접수]');
    bits.push('접수번호 ' + call.id);
    bits.push(call.customer.name + ' ' + call.customer.phone);
    bits.push(routeText(call));
    bits.push('차량 ' + (call.vehicle && call.vehicle.gear || '') + '/' + (call.vehicle && call.vehicle.type || ''));
    bits.push('최종요금 ' + won(f.finalFare) + (inc > 0 ? ' (원요금 ' + won(f.originalFare) + ' + 요금 인상 ' + won(inc) + ')' : ''));
    if (call.pointsUsed > 0) bits.push('포인트 사용 ' + won(call.pointsUsed) + ' → 예상 결제 ' + won(Math.max(0, (f.finalFare || 0) - call.pointsUsed)));
    if (call.memo) bits.push('메모: ' + call.memo);
    return bits.join(' / ');
  }

  function buildChannelPayload(call, channel, cfg) {
    var chCfg = (cfg || loadConfig())[channel];
    var f = call.fare || {};
    var incList = (f.increases || []).map(function (x) {
      return { at: x.at, added: x.added, prevFare: x.prevFare, newFare: x.newFare, by: x.by || 'user' };
    });
    var isResend = (f.resendCount || 0) > 0 || (Number(call.reDispatchCount) || 0) > 0;
    var lastCancelAt = (call.driverCancels && call.driverCancels.length) ? call.driverCancels[call.driverCancels.length - 1].at : null;
    var lastIncAt = (f.increases && f.increases.length) ? f.increases[f.increases.length - 1].at : null;
    var event = 'new_call';
    if (isResend) {
      event = incList.length ? 'fare_increase_resend' : 'call_resend';
      if (lastCancelAt && (!lastIncAt || new Date(lastCancelAt).getTime() >= new Date(lastIncAt).getTime())) {
        event = 'driver_cancel_redispatch';
      }
    }
    return {
      apiVersion: 'baro-ansim-adapter/1.0',
      adapter: 'baro-ansim-pwa',
      channel: channel,
      event: event,
      vendorCode: (chCfg && chCfg.vendorCode) || '',
      receiptNo: call.id,
      resendCount: f.resendCount || 0,
      reDispatch: (Number(call.reDispatchCount) || 0) > 0,
      reDispatchCount: Number(call.reDispatchCount) || 0,
      prevCancelReason: call.prevCancelReason || '',
      driverCancelHistory: (call.driverCancels || []).map(function (d) { return { at: d.at, reason: d.reason, prevStatus: d.prevStatus, driverName: d.driverName, by: d.by }; }),
      driver: call.driver ? { name: call.driver.name, phone: call.driver.phone || '', etaMin: call.driver.etaMin || null, channel: call.driver.channel || null, test: !!call.driver.test } : null,
      requestedAt: new Date().toISOString(),
      customer: { name: call.customer.name, phone: call.customer.phone },
      pickup: { address: call.pickup.address, detail: call.pickup.detail || '', lat: call.pickup.lat == null ? null : call.pickup.lat, lng: call.pickup.lng == null ? null : call.pickup.lng },
      waypoints: (call.waypoints || []).map(function (w) { return { address: w.address, lat: w.lat == null ? null : w.lat, lng: w.lng == null ? null : w.lng }; }),
      destination: { address: call.destination.address, lat: call.destination.lat == null ? null : call.destination.lat, lng: call.destination.lng == null ? null : call.destination.lng },
      vehicle: { gear: call.vehicle.gear, type: call.vehicle.type },
      requestMemo: call.memo || '',
      fare: {
        currency: 'KRW',
        initialFare: f.originalFare,
        increaseTotal: Math.max(0, (f.finalFare || 0) - (f.originalFare || 0)),
        finalFare: f.finalFare,
        suggestedFare: f.suggestedFare == null ? f.finalFare : f.suggestedFare,
        logiFare: f.logiFare == null ? null : f.logiFare,
        callmannerFare: f.callmannerFare == null ? null : f.callmannerFare,
        fareSource: f.source || 'admin_config',
        pointsUsed: call.pointsUsed || 0,
        estimatedPay: Math.max(0, (f.finalFare || 0) - (call.pointsUsed || 0))
      },
      fareHistory: incList,
      callCenterSummary: buildSummaryText(call, channel)
    };
  }

  /* ---------- points ledger ---------- */
  /* entry: {type:'earn'|'use'|'refund'|'admin_add'|'admin_sub'|'demo', amount(부호 있는 정수), memo, callId} */
  function applyLedger(user, entry, at) {
    user.ledger = Array.isArray(user.ledger) ? user.ledger : [];
    user.points = Number(user.points) || 0;
    var delta = Math.round(Number(entry.amount) || 0);
    user.points = Math.max(0, user.points + delta);
    if (delta > 0) user.totalEarned = (Number(user.totalEarned) || 0) + delta;
    if (delta < 0) user.totalUsed = (Number(user.totalUsed) || 0) + Math.abs(delta);
    var rec = {
      id: uid('lg'),
      at: at || new Date().toISOString(),
      type: entry.type || 'earn',
      amount: delta,
      memo: entry.memo || '',
      callId: entry.callId || '',
      balanceAfter: user.points
    };
    user.ledger.unshift(rec);
    return rec;
  }

  var LEDGER_LABEL = {
    earn: { label: '이용 적립', cls: 'earn' },
    use: { label: '포인트 사용', cls: 'use' },
    refund: { label: '취소 환급', cls: 'refund' },
    admin_add: { label: '관리자 지급', cls: 'earn' },
    admin_sub: { label: '관리자 차감', cls: 'use' },
    demo: { label: '데모 시작', cls: 'demo' }
  };

  /* ---------- call mutations (calls/users 배열을 직접 수정 후 저장) ---------- */
  function pushHistory(call, status, by, memo) {
    call.history = Array.isArray(call.history) ? call.history : [];
    call.history.push({ at: new Date().toISOString(), status: status, by: by || 'system', memo: memo || '' });
  }

  function awardCompletion(call, users, cfg, by) {
    if (call.pointEarned) return 0;
    var user = users[call.userPhone];
    if (!user) return 0;
    var earn = Math.max(0, Math.round(Number(cfg.earnPoints) || 0));
    call.pointEarned = true;
    call.earnedPoints = earn;
    user.totalCalls = (Number(user.totalCalls) || 0) + 1;
    if (earn > 0) {
      applyLedger(user, {
        type: 'earn', amount: earn, callId: call.id,
        memo: '대리운전 1회 이용 자동 적립' + (by === 'admin' ? ' (관리자 완료 처리)' : '')
      });
    }
    return earn;
  }

  function setCallStatus(call, newStatus, users, cfg, by) {
    if (!call) return { ok: false, message: '호출을 찾을 수 없습니다.' };
    if (call.status === 'done') return { ok: false, message: '이미 운행 완료된 호출입니다.' };
    if (call.status === 'cancelled') return { ok: false, message: '이미 취소된 호출입니다.' };
    var now = new Date().toISOString();
    if (newStatus === 'cancelled') {
      call.status = 'cancelled';
      call.cancelledAt = now;
      call.cancelledBy = by || 'user';
      if (call.pointsUsed > 0 && !call.pointsRefunded) {
        var u = users[call.userPhone];
        if (u) {
          applyLedger(u, { type: 'refund', amount: call.pointsUsed, callId: call.id, memo: '호출 취소 · 사용 포인트 환급' }, now);
          call.pointsRefunded = true;
        }
      }
      pushHistory(call, 'cancelled', by || 'user', '호출 취소');
      return { ok: true, call: call };
    }
    var curIdx = STATUS_ORDER.indexOf(call.status);
    var newIdx = STATUS_ORDER.indexOf(newStatus);
    if (newIdx < 0) return { ok: false, message: '알 수 없는 상태입니다.' };
    if (newIdx <= curIdx) return { ok: false, message: '이미 진행된 단계입니다.' };
    call.status = newStatus;
    pushHistory(call, newStatus, by || 'system', '');
    var earned = 0;
    if (newStatus === 'done') {
      call.completedAt = now;
      call.completedBy = by || 'system';
      earned = awardCompletion(call, users, cfg, by);
    }
    return { ok: true, call: call, earned: earned };
  }

  function nextStatus(status) {
    var i = STATUS_ORDER.indexOf(status);
    if (i < 0 || i >= STATUS_ORDER.length - 1) return null;
    return STATUS_ORDER[i + 1];
  }

  /* 요금 인상(소비자) — calls 배열의 call 객체를 직접 갱신 */
  function raiseFare(call, opts, by) {
    opts = opts || {};
    var f = call.fare = call.fare || {};
    f.originalFare = Number(f.originalFare) || 0;
    f.finalFare = Number(f.finalFare) || f.originalFare;
    f.increases = Array.isArray(f.increases) ? f.increases : [];

    var newFare = 0, mode = opts.mode || 'add';
    if (mode === 'final') {
      newFare = Math.round(Number(opts.value) || 0);
    } else {
      newFare = f.finalFare + Math.round(Number(opts.value) || 0);
    }
    newFare = Math.round(newFare / 100) * 100;
    if (!(newFare > f.finalFare)) {
      return { ok: false, message: '현재 최종 요금(' + won(f.finalFare) + ')보다 높은 금액이어야 합니다.' };
    }
    var now = new Date().toISOString();
    var added = newFare - f.finalFare;
    var prevFare = f.finalFare;
    f.finalFare = newFare;
    f.resendCount = (Number(f.resendCount) || 0) + 1;
    f.increases.push({ at: now, added: added, prevFare: prevFare, newFare: newFare, mode: mode, by: by || 'user' });
    pushHistory(call, call.status, by || 'user', '요금 인상 +' + won(added) + ' → ' + won(newFare));
    return { ok: true, added: added, prevFare: prevFare, newFare: newFare };
  }

  /* ---------- 기사 배정 / 기사 취소 → 자동 재등록 / 알림 ---------- */
  var DRIVER_NAMES = ['김OO', '박OO', '이OO', '최OO', '정OO'];

  function channelsForChannel(channel, cfg) {
    if (channel === 'both') {
      var list = [];
      if (cfg.logi.enabled) list.push('logi');
      if (cfg.callmanner.enabled) list.push('callmanner');
      if (!list.length) list = ['logi', 'callmanner'];
      return list;
    }
    return [channel];
  }

  function addNotification(call, n) {
    call.notifications = Array.isArray(call.notifications) ? call.notifications : [];
    var rec = {
      id: uid('nt'),
      at: n.at || new Date().toISOString(),
      type: n.type || 'info',
      title: n.title || '',
      body: n.body || '',
      callId: call.id
    };
    call.notifications.push(rec);
    return rec;
  }

  /* 관리자 또는 테스트에서 기사 배정 처리 */
  function assignDriver(call, users, cfg, by, opts) {
    opts = opts || {};
    if (!call) return { ok: false, message: '호출을 찾을 수 없습니다.' };
    if (call.status === 'done') return { ok: false, message: '이미 운행 완료된 호출입니다.' };
    if (call.status === 'cancelled') return { ok: false, message: '이미 취소된 호출입니다.' };
    if (call.status === 'assigned' || call.status === 'driving') return { ok: false, message: '이미 기사님이 배정되어 있습니다.' };
    var now = new Date().toISOString();
    var chs = channelsForChannel(call.channel, cfg);
    var chan = opts.channel || chs[0] || 'logi';
    var name = (opts.name || '').trim() || (DRIVER_NAMES[Math.floor(Math.random() * DRIVER_NAMES.length)] + ' 기사님');
    var etaMin = Number(opts.etaMin) > 0 ? Math.round(Number(opts.etaMin)) : (4 + Math.floor(Math.random() * 5));
    call.driver = {
      name: name,
      phone: (opts.phone || '').trim(),
      etaMin: etaMin,
      channel: chan,
      assignedAt: now,
      assignedBy: by || 'system',
      test: !(opts.phone && String(opts.phone).trim())
    };
    call.status = 'assigned';
    call.assignedAt = now;
    pushHistory(call, 'assigned', by || 'system', '기사 배정 완료 · ' + CHANNEL_SHORT[chan] + ' ' + name + ' · 예상 도착 약 ' + etaMin + '분');
    var title = '🎉 기사님이 접수(배정)되었습니다!';
    var body = '[' + CHANNEL_SHORT[chan] + '] ' + name + ' · 예상 도착 약 ' + etaMin + '분';
    var notif = addNotification(call, { type: 'assigned', title: title, body: body, at: now });
    return { ok: true, call: call, notification: notif, driver: call.driver };
  }

  /* 기사 취소 → 경로·요금·포인트 승계 + 자동 재등록(배차 중 상태로 전환) */
  function driverCancel(call, users, cfg, by, reason) {
    if (!call) return { ok: false, message: '호출을 찾을 수 없습니다.' };
    if (!(call.status === 'assigned' || call.status === 'driving')) {
      return { ok: false, message: '기사 배정 완료 또는 이동 중 상태에서만 기사 취소를 처리할 수 있습니다.' };
    }
    var now = new Date().toISOString();
    var prevStatus = call.status;
    var driverName = call.driver ? call.driver.name : '기사님';
    reason = (reason || '').trim() || '기사 사정으로 배차 취소';
    call.driverCancels = Array.isArray(call.driverCancels) ? call.driverCancels : [];
    call.driverCancels.push({ at: now, reason: reason, prevStatus: prevStatus, driverName: driverName, by: by || 'system' });
    call.reDispatchCount = (Number(call.reDispatchCount) || 0) + 1;
    call.prevCancelReason = reason;
    call.driver = null;
    call.status = 'sent'; /* 배차 중(재접수) 상태 — 포인트는 승계(중복 차감·환급 없음) */
    call.autoRedispatchAt = now;
    pushHistory(call, 'driver_cancel', by || 'system', '기사 취소(' + reason + ') · ' + driverName);
    pushHistory(call, 'sent', by || 'system', '자동 재등록 완료 (#' + call.reDispatchCount + '회) · 기존 경로·요금·포인트 승계');
    var notif = addNotification(call, {
      type: 'driver_cancel_redispatch', at: now,
      title: '⚠️ 기사님이 배차를 취소했어요',
      body: '기존 경로·요금 그대로 로지·콜마너에 자동 재등록했습니다! (재등록 #' + call.reDispatchCount + '회)'
    });
    return { ok: true, call: call, notification: notif, reDispatchCount: call.reDispatchCount };
  }

  /* 자동 재등록 시 로지·콜마너 페이로드/배달 상태를 다시 큐에 올린다(관리자 처리용) */
  function prepareRedispatch(call, cfg) {
    var channels = channelsForChannel(call.channel, cfg);
    call.payloads = call.payloads || {};
    call.deliveries = call.deliveries || {};
    var now = new Date().toISOString();
    channels.forEach(function (ch) {
      call.payloads[ch] = buildChannelPayload(call, ch, cfg);
      var mode = cfg[ch].mode;
      var msg;
      if (mode === 'webhook' && cfg[ch].endpoint) msg = '기사 취소 자동 재등록 · 웹훅 전송 대기열 등록';
      else if (mode === 'manual') msg = '기사 취소 자동 재등록 · 수동 복사 필요';
      else msg = '기사 취소 자동 재등록 · 연동 테스트(대기열 등록 완료)';
      call.deliveries[ch] = { state: 'queued', mode: mode, httpStatus: null, resend: true, message: msg, at: now };
    });
  }

  function maskSecret(s) {
    s = String(s || '');
    if (!s) return '';
    if (s.length <= 4) return '••••';
    return '••••••••' + s.slice(-4);
  }

  global.BaroAnsim = {
    KEYS: KEYS, APP: APP, STATUS_LABEL: STATUS_LABEL, statusLabel: statusLabel, STATUS_ORDER: STATUS_ORDER, STATUS_STEP_NAME: STATUS_STEP_NAME,
    channelsForChannel: channelsForChannel, addNotification: addNotification,
    assignDriver: assignDriver, driverCancel: driverCancel, prepareRedispatch: prepareRedispatch,
    CHANNEL_LABEL: CHANNEL_LABEL, CHANNEL_SHORT: CHANNEL_SHORT, MODE_LABEL: MODE_LABEL, LEDGER_LABEL: LEDGER_LABEL,
    defaultConfig: defaultConfig, defaultChannel: defaultChannel, loadConfig: loadConfig, saveConfig: saveConfig,
    loadUsers: loadUsers, saveUsers: saveUsers, loadCalls: loadCalls, saveCalls: saveCalls,
    readJSON: readJSON, writeJSON: writeJSON,
    getSession: getSession, setSession: setSession, clearSession: clearSession,
    onlyDigits: onlyDigits, formatPhone: formatPhone, canonicalPhone: canonicalPhone,
    won: won, num: num, dateKey: dateKey, fmtDateTime: fmtDateTime, fmtFullDateTime: fmtFullDateTime, fmtTime: fmtTime,
    esc: esc, uid: uid, genReceiptNo: genReceiptNo,
    haversineKm: haversineKm, estimateDistanceKm: estimateDistanceKm, isNightAt: isNightAt,
    calcChannelFare: calcChannelFare, computeChannelFares: computeChannelFares,
    routeText: routeText, buildSummaryText: buildSummaryText, buildChannelPayload: buildChannelPayload,
    applyLedger: applyLedger, awardCompletion: awardCompletion, setCallStatus: setCallStatus,
    nextStatus: nextStatus, raiseFare: raiseFare, maskSecret: maskSecret, pushHistory: pushHistory
  };
})(window);
