/* 바로안심 대리 (BARO ANSIM) — 관리자 콘솔 로직
   소비자 앱과 같은 origin/localStorage(baro_ansim_users / baro_ansim_calls / baro_ansim_config)를 공유한다. */
(function () {
  'use strict';
  var B = window.BaroAnsim;
  function $(id) { return document.getElementById(id); }

  var AUTH_KEY = 'baro_ansim_admin_auth';
  var state = {
    atab: 'dash',
    filter: 'all',
    openPayload: null,
    openMemberForm: null,
    openMemberLedger: null,
    dlgCb: null,
    settingsBuilt: false
  };

  function toast(msg, ms) {
    var t = $('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove('show'); }, ms || 2800);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return false; });
    }
    var ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    var ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta); return ok;
  }

  function openADialog(opts) {
    state.dlgCb = opts.onOk || null;
    $('adlgTitle').textContent = opts.title || '';
    $('adlgBody').innerHTML = opts.html || '';
    $('adlgOk').textContent = opts.okText || '확인';
    $('adlgCancel').textContent = opts.cancelText || '취소';
    $('adlgOk').className = 'btn ' + (opts.danger ? 'danger' : 'primary');
    $('adminDialog').hidden = false;
  }
  function closeADialog() { $('adminDialog').hidden = true; state.dlgCb = null; }

  /* ============================ 인증 ============================ */
  function isAuthed() { try { return sessionStorage.getItem(AUTH_KEY) === '1'; } catch (e) { return false; } }
  function tryLogin() {
    var err = $('adminLoginErr'); err.hidden = true;
    var cfg = B.loadConfig();
    var pin = $('adminPinInput').value;
    if (!pin) { err.textContent = '관리자 비밀번호를 입력해 주세요.'; err.hidden = false; return; }
    if (pin !== String(cfg.adminPin)) { err.textContent = '관리자 비밀번호가 맞지 않습니다. (기본값: moaon1900)'; err.hidden = false; return; }
    try { sessionStorage.setItem(AUTH_KEY, '1'); } catch (e) {}
    showAdmin();
  }
  function logout() {
    try { sessionStorage.removeItem(AUTH_KEY); } catch (e) {}
    $('adminApp').hidden = true; $('adminLogin').hidden = false; $('adminPinInput').value = '';
  }
  function showAdmin() {
    $('adminLogin').hidden = true; $('adminApp').hidden = false;
    renderCurrent();
    startPolling();
  }

  /* ============================ 탭 ============================ */
  function switchTab(tab) {
    state.atab = tab;
    ['dash', 'calls', 'settings', 'members'].forEach(function (t) { $('atab-' + t).hidden = t !== tab; });
    document.querySelectorAll('.ah-tabs button').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-atab') === tab); });
    renderCurrent();
    window.scrollTo(0, 0);
  }
  function renderCurrent() {
    if (!isAuthed()) return;
    if (state.atab === 'dash') renderDash();
    else if (state.atab === 'calls') renderCalls();
    else if (state.atab === 'settings') { if (!state.settingsBuilt) { renderSettings(); state.settingsBuilt = true; } }
    else if (state.atab === 'members') renderMembers();
  }

  /* ============================ 대시보드 ============================ */
  function allUsers() {
    var users = B.loadUsers();
    return Object.keys(users).map(function (k) { return users[k]; }).sort(function (a, b) { return new Date(b.createdAt || 0) - new Date(a.createdAt || 0); });
  }
  function fareSummaryText(c) {
    var tier = (c.fareMode === 'tier' && c.tiers && c.tiers.length) ? ('구간표 ' + c.tiers[0].upToKm + 'km→' + B.won(c.tiers[0].fare) + ' … ' + c.tiers[c.tiers.length - 1].upToKm + 'km→' + B.won(c.tiers[c.tiers.length - 1].fare)) : ('기본요금 ' + B.won(c.baseFare));
    return tier + ' · km당 ' + B.won(c.perKm) + ' · 경유 ' + B.won(c.viaFee) + ' · 심야 ' + c.nightPct + '% (' + c.nightFrom + '~' + c.nightTo + ')';
  }

  function renderDash() {
    var cfg = B.loadConfig();
    var users = allUsers();
    var calls = B.loadCalls();
    var totalPoints = 0, totalEarned = 0;
    users.forEach(function (u) { totalPoints += Number(u.points) || 0; totalEarned += Number(u.totalEarned) || 0; });
    var cnt = {};
    B.STATUS_ORDER.concat(['cancelled']).forEach(function (s) { cnt[s] = 0; });
    var reDispatch = 0, pointUsed = 0, earnedByCalls = 0;
    calls.forEach(function (c) {
      cnt[c.status] = (cnt[c.status] || 0) + 1;
      reDispatch += Number(c.reDispatchCount) || 0;
      pointUsed += Number(c.pointsUsed) || 0;
      if (c.pointEarned) earnedByCalls += Number(c.earnedPoints) || 0;
    });

    var html = '<h2 class="atab-title">📊 운영 대시보드</h2>' +
      '<div class="notice">ℹ️ <b>데이터 저장 안내</b> — 현재 데이터는 서버 없이 <b>이 브라우저의 localStorage</b>에 저장됩니다(회원·호출·포인트·설정). 소비자 앱과 같은 브라우저·기기에서 만든 데이터가 여기에 실시간으로 보이며, 다른 기기끼리 공유·실시간 배차를 하려면 서버 DB(백엔드)와 로지·콜마너 중계 API 연동이 필요합니다.</div>';

    html += '<div class="stat-grid">' +
      '<div class="stat-box gold"><div class="sb-label">보유 포인트 합계</div><div class="sb-val">' + B.num(totalPoints) + 'P</div><div class="sb-sub">누적 적립 ' + B.num(totalEarned) + 'P</div></div>' +
      '<div class="stat-box"><div class="sb-label">가입 회원</div><div class="sb-val">' + users.length + '명</div><div class="sb-sub">데모 포함</div></div>' +
      '<div class="stat-box"><div class="sb-label">총 콜 접수</div><div class="sb-val">' + calls.length + '건</div><div class="sb-sub">운행 완료 ' + cnt.done + '건 · 취소 ' + cnt.cancelled + '건</div></div>' +
      '<div class="stat-box"><div class="sb-label">접수 대기·배차 중</div><div class="sb-val">' + (cnt.received + cnt.sent) + '건</div><div class="sb-sub">접수 대기 ' + cnt.received + ' · 배차 중 ' + cnt.sent + '</div></div>' +
      '<div class="stat-box"><div class="sb-label">기사 배정·이동 중</div><div class="sb-val">' + (cnt.assigned + cnt.driving) + '건</div><div class="sb-sub">배정 ' + cnt.assigned + ' · 이동/운행 ' + cnt.driving + '</div></div>' +
      '<div class="stat-box"><div class="sb-label">기사 취소 자동 재등록</div><div class="sb-val">' + reDispatch + '회</div><div class="sb-sub">포인트 승계 유지</div></div>' +
      '<div class="stat-box"><div class="sb-label">누적 포인트 사용</div><div class="sb-val">' + B.num(pointUsed) + 'P</div><div class="sb-sub">운행 완료 적립 ' + B.num(earnedByCalls) + 'P</div></div>' +
      '</div>';

    html += '<div class="stat-grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr))">';
    ['logi', 'callmanner'].forEach(function (ch) {
      var c = cfg[ch];
      html += '<div class="card" style="margin-bottom:0">' +
        '<div class="set-head"><h2>' + (ch === 'logi' ? '로지(Logi)' : '콜마너(CallManner)') + '</h2>' +
        '<span class="badge ' + (c.enabled ? 'ok' : 'muted') + '">' + (c.enabled ? '사용' : '사용 중지') + '</span> ' +
        '<span class="badge ' + (c.mode === 'webhook' ? 'info' : c.mode === 'manual' ? 'muted' : 'test') + '">' + B.esc(B.MODE_LABEL[c.mode]) + '</span></div>' +
        '<div style="font-size:.86rem;font-weight:700;color:var(--muted);line-height:1.6">' +
        '업체코드: ' + (c.vendorCode ? B.esc(c.vendorCode) : '<span style="color:var(--danger)">미입력</span>') + '<br>' +
        '엔드포인트: ' + (c.endpoint ? B.esc(c.endpoint) : '미설정') + '<br>' +
        '인증 헤더 키: ' + (c.authKey ? B.esc(B.maskSecret(c.authKey)) : '미설정') + '<br>' +
        '<span style="color:var(--gold-d)">요금: ' + B.esc(fareSummaryText(c)) + '</span></div></div>';
    });
    html += '</div>';

    html += '<h3 class="atab-title" style="font-size:1.08rem;margin-top:18px">최근 콜 접수</h3>';
    var recent = calls.slice().reverse().slice(0, 5);
    if (!recent.length) html += '<div class="card"><div class="empty">아직 접수된 콜이 없습니다. 소비자 앱에서 호출하면 여기에 표시됩니다.</div></div>';
    else {
      html += '<div class="card" style="padding:6px 12px">';
      recent.forEach(function (c) {
        html += '<div style="display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line-2)">' +
          '<b style="font-size:.92rem">' + B.esc(c.id) + '</b>' +
          '<span class="badge ' + (c.status === 'done' ? 'ok' : c.status === 'cancelled' ? 'danger' : 'info') + '">' + B.esc(B.statusLabel(c)) + '</span>' +
          '<span style="font-size:.86rem;font-weight:700">' + B.esc(c.customer.name) + ' · ' + B.esc(shortAddr(c.pickup.address)) + ' → ' + B.esc(shortAddr(c.destination.address)) + '</span>' +
          '<b style="margin-left:auto;color:var(--gold-d)">' + B.won(c.fare.finalFare) + '</b>' +
          '<button type="button" class="btn ghost small" data-go-call="' + B.esc(c.id) + '">보기</button></div>';
      });
      html += '</div>';
    }
    $('atab-dash').innerHTML = html;
  }
  function shortAddr(a) { a = String(a || ''); return a.length > 16 ? a.slice(0, 15) + '…' : a; }

  /* ============================ 콜 접수·배차 ============================ */
  var FILTERS = [
    { key: 'all', label: '전체' },
    { key: 'received', label: '접수 대기' },
    { key: 'sent', label: '배차 중' },
    { key: 'assigned', label: '기사 배정' },
    { key: 'driving', label: '이동·운행 중' },
    { key: 'done', label: '운행 완료' },
    { key: 'cancelled', label: '취소' }
  ];

  function renderCalls() {
    var cfg = B.loadConfig();
    var calls = B.loadCalls().slice().reverse();
    var counts = { all: calls.length };
    calls.forEach(function (c) { counts[c.status] = (counts[c.status] || 0) + 1; });
    var list = state.filter === 'all' ? calls : calls.filter(function (c) { return c.status === state.filter; });

    var html = '<h2 class="atab-title">📞 실시간 콜 접수 내역 · 배차 제어</h2>' +
      '<div class="atab-sub">기사 배정 시 소비자에게 즉시 알림이 가고, [기사 취소 → 자동 재등록] 시 기존 경로·요금·포인트 승계 그대로 로지·콜마너에 재접수됩니다. (자동 새로고침 2초)</div>';
    html += '<div class="filters">' + FILTERS.map(function (f) {
      return '<button type="button" class="fchip' + (state.filter === f.key ? ' active' : '') + '" data-filter="' + f.key + '">' + f.label + ' ' + (counts[f.key] || 0) + '</button>';
    }).join('') + '</div>';

    if (!list.length) {
      html += '<div class="card"><div class="empty">' + (state.filter === 'all' ? '아직 접수된 콜이 없습니다.' : '이 상태의 콜이 없습니다.') + '</div></div>';
    }

    list.forEach(function (c) { html += buildCallCard(c, cfg); });
    $('atab-calls').innerHTML = html;
  }

  function buildCallCard(c, cfg) {
    var f = c.fare || {};
    var inc = Math.max(0, (f.finalFare || 0) - (f.originalFare || 0));
    var pay = Math.max(0, (f.finalFare || 0) - (c.pointsUsed || 0));
    var chs = B.channelsForChannel(c.channel, cfg);
    var html = '<div class="call-card" data-call="' + B.esc(c.id) + '">';

    html += '<div class="cc-top"><span class="cc-id">' + B.esc(c.id) + '</span>' +
      '<span class="badge ' + (c.status === 'done' ? 'ok' : c.status === 'cancelled' ? 'danger' : c.status === 'assigned' || c.status === 'driving' ? 'info' : 'test') + '">' + B.esc(B.statusLabel(c)) + '</span>' +
      ((c.reDispatchCount || 0) > 0 ? '<span class="badge gold">재접수 ' + c.reDispatchCount + '회</span>' : '') +
      '<span class="badge muted">' + B.esc(chs.map(function (x) { return B.CHANNEL_SHORT[x]; }).join(' + ')) + '</span>' +
      (inc > 0 ? '<span class="badge gold">요금 인상 +' + B.won(inc) + '</span>' : '') +
      '<span class="cc-time">' + B.fmtFullDateTime(c.createdAt) + '</span></div>';

    html += '<div class="cc-route">' + B.esc(c.pickup.address) + (c.pickup.detail ? ' (' + B.esc(c.pickup.detail) + ')' : '') +
      (c.waypoints || []).map(function (w, i) { return ' <span class="ar">→</span> [경유' + (i + 1) + '] ' + B.esc(w.address); }).join('') +
      ' <span class="ar">→</span> ' + B.esc(c.destination.address) + '</div>';

    html += '<div class="cc-grid">' +
      '<div><span class="k">고객</span><span class="v">' + B.esc(c.customer.name) + ' · ' + B.esc(c.customer.phone) + '</span></div>' +
      '<div><span class="k">차량</span><span class="v">' + B.esc(c.vehicle.gear) + ' · ' + B.esc(c.vehicle.type) + '</span></div>' +
      (c.memo ? '<div><span class="k">요청 메모</span><span class="v">' + B.esc(c.memo) + '</span></div>' : '') +
      '<div><span class="k">전송 상태</span><span class="v">' +
      chs.map(function (ch) {
        var d = c.deliveries && c.deliveries[ch];
        if (!d) return '<span class="badge test">' + B.CHANNEL_SHORT[ch] + ' · 미전송</span>';
        var cls = d.state === 'sent' ? 'ok' : d.mode === 'test' ? 'test' : 'muted';
        return '<span class="badge ' + cls + '">' + B.CHANNEL_SHORT[ch] + ' · ' + B.esc(d.message) + '</span>';
      }).join(' ') + '</span></div>' +
      '</div>';

    if (c.driver) {
      html += '<div class="cc-meta">🧑‍✈️ 배정 기사: <b style="color:var(--ink)">' + B.esc(c.driver.name) + '</b> (' + B.esc(B.CHANNEL_SHORT[c.driver.channel] || '') + ') · 예상 도착 약 ' + c.driver.etaMin + '분 · ' +
        (c.driver.phone ? B.esc(c.driver.phone) : '연락처 미등록(테스트 배정)') + ' · 배정 ' + B.fmtFullDateTime(c.driver.assignedAt) + '</div>';
    }

    html += '<div class="fare-line">' +
      '<span>원래 요금 <b>' + B.won(f.originalFare) + '</b></span>' +
      (inc > 0 ? '<span class="inc">+ 인상 ' + B.won(inc) + '</span>' : '') +
      '<span>= 최종 요금 <span class="big">' + B.won(f.finalFare) + '</span></span>' +
      ((c.pointsUsed || 0) > 0 ? '<span class="pts">포인트 사용 -' + B.won(c.pointsUsed) + (c.pointsRefunded ? ' (환급됨)' : '') + '</span>' : '<span>포인트 사용 0원</span>') +
      '<span>= 고객 현장 결제 예상 <b>' + B.won(pay) + '</b></span>' +
      '<span style="color:var(--muted);font-weight:600">기사 안내 요금 ' + B.won(f.finalFare) + '</span>' +
      '</div>';

    if ((f.increases || []).length) {
      html += '<div class="inc-hist"><b>요금 인상 이력 (' + f.increases.length + '회)</b>' + f.increases.map(function (x) {
        return '<div><span>' + B.fmtFullDateTime(x.at) + ' · +' + B.won(x.added) + '</span><span>' + B.won(x.prevFare) + ' → ' + B.won(x.newFare) + '</span></div>';
      }).join('') + '</div>';
    }
    if ((c.driverCancels || []).length) {
      html += '<div class="inc-hist"><b>기사 취소 이력 (' + c.driverCancels.length + '회)</b>' + c.driverCancels.map(function (x) {
        return '<div><span>' + B.fmtFullDateTime(x.at) + ' · ' + B.esc(x.driverName || '기사님') + '</span><span>' + B.esc(x.reason) + ' → 자동 재등록</span></div>';
      }).join('') + '</div>';
    }

    // 액션 버튼
    html += '<div class="cc-actions">';
    if (c.status === 'received' || c.status === 'sent') {
      html += '<button type="button" class="btn primary small" data-cact="assign">🧑‍✈️ 기사 배정</button>';
      html += '<button type="button" class="btn danger small" data-cact="finalCancel">최종 취소 (포인트 환급)</button>';
    } else if (c.status === 'assigned') {
      html += '<button type="button" class="btn primary small" data-cact="driving">🚗 이동 시작 (운행 중)</button>';
      html += '<button type="button" class="btn gold small" data-cact="driverCancel">⚠️ 기사 취소 → 자동 재등록</button>';
      html += '<button type="button" class="btn danger small" data-cact="finalCancel">최종 취소 (포인트 환급)</button>';
    } else if (c.status === 'driving') {
      html += '<button type="button" class="btn gold small" data-cact="done">✅ 운행 완료 (+' + B.num(cfg.earnPoints) + 'P 적립)</button>';
      html += '<button type="button" class="btn ghost small" data-cact="driverCancel">⚠️ 기사 취소 → 자동 재등록</button>';
      html += '<button type="button" class="btn danger small" data-cact="finalCancel">최종 취소 (포인트 환급)</button>';
    }
    html += '<button type="button" class="btn ghost small" data-cact="copy">📋 접수문 복사</button>' +
      '<button type="button" class="btn ghost small" data-cact="payload">🧾 JSON ' + (state.openPayload === c.id ? '숨기기' : '보기') + '</button>';
    html += '</div>';

    // 이력
    if ((c.history || []).length) {
      html += '<div class="cc-meta">';
      (c.history || []).slice().reverse().forEach(function (h) {
        var memo = h.memo || B.STATUS_LABEL[h.status] || h.status;
        var cls = (h.status === 'driver_cancel' || (h.memo && h.memo.indexOf('기사 취소') >= 0)) ? ' dc' : '';
        html += '<div class="hist-row' + cls + '"><span class="t">' + B.fmtFullDateTime(h.at) + '</span><span>' + B.esc(memo) + '</span></div>';
      });
      html += '</div>';
    }

    if (state.openPayload === c.id) {
      var payloadObj = {};
      chs.forEach(function (ch) { payloadObj[ch] = (c.payloads && c.payloads[ch]) ? c.payloads[ch] : B.buildChannelPayload(c, ch, cfg); });
      html += '<div class="cc-actions" style="margin-top:8px"><button type="button" class="btn ghost small" data-cact="copyPayload">📋 JSON 페이로드 복사</button></div>';
      html += '<pre class="payload-box">' + B.esc(JSON.stringify(payloadObj, null, 2)) + '</pre>';
    }
    html += '</div>';
    return html;
  }

  function findCall(id) { return B.loadCalls().filter(function (c) { return c.id === id; })[0] || null; }

  function adminAssign(callId) {
    var call = findCall(callId); if (!call) return;
    var chs = B.channelsForChannel(call.channel, B.loadConfig());
    openADialog({
      title: '🧑‍✈️ 기사 배정', okText: '기사 배정 완료',
      html: '<p>기사님을 배정하면 소비자 화면 상단에 <b>“기사님이 접수(배정)되었습니다” 알림 배너</b>와 브라우저 알림·진동이 즉시 표시됩니다.</p>' +
        '<label class="field"><span>기사님 이름 (비우면 자동 배정: 김OO 기사님)</span><input id="adlgDriverName" type="text" placeholder="예: 김OO 기사님"></label>' +
        '<label class="field"><span>기사님 연락처 (선택 · 비우면 테스트 배정으로 표시)</span><input id="adlgDriverPhone" type="text" inputmode="tel" placeholder="예: 010-0000-0000"></label>' +
        '<label class="field"><span>예상 도착 (분)</span><input id="adlgDriverEta" type="number" min="1" value="5"></label>' +
        '<label class="field"><span>배차 채널</span><select id="adlgDriverCh">' + chs.map(function (c) { return '<option value="' + c + '">' + B.CHANNEL_SHORT[c] + '</option>'; }).join('') + '</select></label>',
      onOk: function () {
        var name = $('adlgDriverName') ? $('adlgDriverName').value : '';
        var phone = $('adlgDriverPhone') ? $('adlgDriverPhone').value : '';
        var eta = $('adlgDriverEta') ? $('adlgDriverEta').value : 5;
        var ch = $('adlgDriverCh') ? $('adlgDriverCh').value : '';
        var calls = B.loadCalls(); var users = B.loadUsers(); var cfg = B.loadConfig();
        var t = null; for (var i = 0; i < calls.length; i++) { if (calls[i].id === callId) { t = calls[i]; break; } }
        if (!t) return;
        var res = B.assignDriver(t, users, cfg, 'admin', { name: name, phone: phone, etaMin: eta, channel: ch });
        if (!res.ok) { toast(res.message); return; }
        B.saveCalls(calls);
        toast('기사 배정 완료 · 소비자에게 배정 알림이 발송되었습니다.');
        renderCurrent();
      }
    });
  }

  function adminDriverCancel(callId) {
    var call = findCall(callId); if (!call) return;
    openADialog({
      title: '⚠️ 기사 취소 → 자동 재등록', okText: '기사 취소 · 자동 재등록', danger: true,
      html: '<p>기사님이 배차를 취소하면 <b>기존 경로·요금(인상액 포함)·사용 포인트 승계 그대로</b> 로지·콜마너에 자동 재등록됩니다.</p>' +
        '<p style="margin-top:6px">· 사용 포인트는 중복 차감·환급 없이 그대로 유지됩니다.<br>· 상태는 <b>배차 중(재등록 #N회)</b>으로 바뀌고 소비자에게 알림이 발송됩니다.</p>' +
        '<label class="field"><span>기사 취소 사유 (선택)</span><input id="adlgCancelReason" type="text" placeholder="예: 기사 사정으로 배차 취소"></label>',
      onOk: function () {
        var reason = ($('adlgCancelReason') ? $('adlgCancelReason').value : '') || '기사 사정으로 배차 취소';
        var calls = B.loadCalls(); var users = B.loadUsers(); var cfg = B.loadConfig();
        var t = null; for (var i = 0; i < calls.length; i++) { if (calls[i].id === callId) { t = calls[i]; break; } }
        if (!t) return;
        var res = B.driverCancel(t, users, cfg, 'admin', reason);
        if (!res.ok) { toast(res.message); return; }
        B.prepareRedispatch(t, cfg);
        B.saveCalls(calls);
        toast('기사 취소 처리 → 자동 재등록 #' + res.reDispatchCount + '회 · 소비자에게 알림이 발송되었습니다.');
        renderCurrent();
      }
    });
  }

  function adminSetStatus(callId, status) {
    var calls = B.loadCalls(); var users = B.loadUsers(); var cfg = B.loadConfig();
    var t = null; for (var i = 0; i < calls.length; i++) { if (calls[i].id === callId) { t = calls[i]; break; } }
    if (!t) return;
    var res = B.setCallStatus(t, status, users, cfg, 'admin');
    if (!res.ok) { toast(res.message); return; }
    B.saveCalls(calls); B.saveUsers(users);
    toast(status === 'done' ? ('운행 완료 처리 · ' + B.won(res.earned || 0) + ' 포인트 자동 적립') : (B.STATUS_LABEL[status] + '로 변경했습니다.'));
    renderCurrent();
  }

  function adminFinalCancel(callId) {
    var call = findCall(callId); if (!call) return;
    openADialog({
      title: '최종 취소', okText: '최종 취소 (포인트 환급)', danger: true,
      html: '<p><b>' + B.esc(call.id) + '</b> 호출을 최종 취소할까요?</p>' +
        ((call.pointsUsed || 0) > 0 && !call.pointsRefunded ? '<p style="margin-top:6px">사용한 포인트 <b>' + B.won(call.pointsUsed) + '</b>가 회원에게 전액 환급됩니다.</p>' : '<p style="margin-top:6px">사용 포인트가 없어 환급할 금액은 없습니다.</p>'),
      onOk: function () { adminSetStatus(callId, 'cancelled'); }
    });
  }

  function adminCopySummary(callId) {
    var call = findCall(callId); if (!call) return;
    var cfg = B.loadConfig();
    var chs = B.channelsForChannel(call.channel, cfg);
    var text = chs.map(function (ch) { return B.buildSummaryText(call, ch); }).join('\n');
    copyText(text).then(function (ok) { toast(ok ? '접수문이 복사되었습니다.' : '복사가 차단되었습니다. JSON 보기에서 직접 복사해 주세요.'); });
  }

  /* ============================ 설정 (연동·요금) ============================ */
  var CH_NAME = { logi: '로지(Logi)', callmanner: '콜마너(CallManner)' };

  function tierRowHtml(t) {
    return '<div class="tier-row"><input type="number" data-tier-km min="0" step="1" value="' + B.esc(t.upToKm) + '"><span>km 이내 →</span>' +
      '<input type="number" data-tier-fare min="0" step="500" value="' + B.esc(t.fare) + '"><span>원</span>' +
      '<button type="button" class="btn danger small" data-sact="delTier">✕ 삭제</button></div>';
  }

  function chCardHtml(ch, c) {
    var p = 'f_' + ch + '_';
    var html = '<div class="set-card" data-setcard="' + ch + '">' +
      '<div class="set-head"><h2>' + CH_NAME[ch] + ' 연동 · 요금 설정</h2>' +
      '<label class="switch"><input type="checkbox" id="' + p + 'enabled"' + (c.enabled ? ' checked' : '') + '> 사용 ON/OFF</label></div>' +
      '<div class="grid2">' +
      '<label class="field"><span>업체코드</span><input id="' + p + 'vendorCode" type="text" value="' + B.esc(c.vendorCode || '') + '" placeholder="로지/콜마너에서 발급받은 업체코드"></label>' +
      '<label class="field"><span>연동 방식</span><select id="' + p + 'mode">' +
      ['test', 'webhook', 'manual'].map(function (m) { return '<option value="' + m + '"' + (c.mode === m ? ' selected' : '') + '>' + B.MODE_LABEL[m] + '</option>'; }).join('') +
      '</select></label>' +
      '<label class="field wide"><span>엔드포인트 URL (중계 웹훅 API — 연동 방식이 [중계 웹훅 API]일 때 POST로 전송)</span><input id="' + p + 'endpoint" type="url" value="' + B.esc(c.endpoint || '') + '" placeholder="https://example.com/api/logi/dispatch"></label>' +
      '<label class="field"><span>인증 헤더 이름</span><input id="' + p + 'headerName" type="text" value="' + B.esc(c.headerName || 'Authorization') + '" placeholder="Authorization"></label>' +
      '<label class="field"><span>인증 헤더 키 (마스킹 저장)</span><input id="' + p + 'authKey" type="password" autocomplete="new-password" placeholder="' + (c.authKey ? '저장됨 ' + B.esc(B.maskSecret(c.authKey)) + ' — 바꾸려면 새 키 입력' : '저장된 키 없음') + '">' +
      '<span class="hint">' + (c.authKey ? '현재 저장된 키: ' + B.esc(B.maskSecret(c.authKey)) + ' · ' : '') + '비워 두면 기존 키 유지</span></label>' +
      (c.authKey ? '<label class="switch" style="min-height:44px;font-size:.86rem;margin-top:6px"><input type="checkbox" id="' + p + 'authKey_clear"> 저장된 인증 헤더 키 삭제</label>' : '') +
      '</div>' +
      '<h3>요금 설정 — 소비자 호출 화면에 자동 입력되는 금액</h3>' +
      '<div class="grid3">' +
      '<label class="field"><span>요금 계산 방식</span><select id="' + p + 'fareMode">' +
      '<option value="tier"' + (c.fareMode === 'tier' ? ' selected' : '') + '>구간별 기본 요금표</option>' +
      '<option value="basic"' + (c.fareMode === 'basic' ? ' selected' : '') + '>기본요금 + km당 추가금</option></select></label>' +
      '<label class="field"><span>기본요금 (원) — [기본요금+km당] 방식</span><input id="' + p + 'baseFare" type="number" min="0" step="500" value="' + B.esc(c.baseFare) + '"></label>' +
      '<label class="field"><span>km당 추가금 (원) — 3km 초과분 또는 요금표 초과분</span><input id="' + p + 'perKm" type="number" min="0" step="100" value="' + B.esc(c.perKm) + '"></label>' +
      '<label class="field"><span>경유지 추가금 (원 / 1곳당)</span><input id="' + p + 'viaFee" type="number" min="0" step="500" value="' + B.esc(c.viaFee) + '"></label>' +
      '<label class="field"><span>심야할증 (%)</span><input id="' + p + 'nightPct" type="number" min="0" max="100" step="5" value="' + B.esc(c.nightPct) + '"></label>' +
      '<label class="field"><span>심야 시간대</span><span class="time-row"><input id="' + p + 'nightFrom" type="time" value="' + B.esc(c.nightFrom) + '"> ~ <input id="' + p + 'nightTo" type="time" value="' + B.esc(c.nightTo) + '"></span></label>' +
      '</div>' +
      '<div class="tiers"><div class="tiers-head"><span>구간별 기본 요금표 (도착지까지 예상 거리 기준 · 위에서부터 첫 번째로 들어맞는 구간 적용, 초과 시 km당 추가금)</span>' +
      '<button type="button" class="btn ghost small" data-sact="addTier">＋ 구간 추가</button></div>' +
      '<div id="' + p + 'tiers">' + (c.tiers || []).map(tierRowHtml).join('') + '</div></div>' +
      '<div class="preview" id="' + p + 'preview"></div>' +
      '</div>';
    return html;
  }

  function renderSettings() {
    var cfg = B.loadConfig();
    var html = '<h2 class="atab-title">⚙️ 로지·콜마너 연동 및 요금 설정</h2>' +
      '<div class="notice">ℹ️ <b>연동 상태 안내</b> — 로지(Logi)·콜마너(CallManner) 업체코드·중계 API가 입력되기 전까지는 접수된 호출이 <b>접수 대기열</b>에 등록되며, 관리자 콘솔에서 접수 내역을 확인할 수 있습니다. 실제 기사 단말 자동 송출을 위해서는 <b>로지소프트·콜마너 업체 계약, 업체코드 발급, 중계 API/웹훅 URL·인증키·허용 IP 등록</b>이 필요합니다. 그 전까지는 소비자 호출 화면의 요금을 <b>아래 채널별 설정 금액</b>으로 자동 입력하고, 접수문 복사·전화 연결로 수동 접수할 수 있게 합니다.</div>' +
      chCardHtml('logi', cfg.logi) + chCardHtml('callmanner', cfg.callmanner);

    html += '<div class="set-card">' +
      '<div class="set-head"><h2>🎁 포인트·문의 공통 설정</h2></div>' +
      '<div class="grid2">' +
      '<label class="field"><span>1회 이용(운행 완료) 자동 적립 포인트 (원)</span><input id="f_earnPoints" type="number" min="0" step="100" value="' + B.esc(cfg.earnPoints) + '"></label>' +
      '<label class="field"><span>대표 문의 전화번호 (소비자 호출 화면 [전화 연결] 표시)</span><input id="f_contactPhone" type="tel" value="' + B.esc(cfg.contactPhone || '') + '" placeholder="예: 1588-0000"></label>' +
      '</div></div>';

    html += '<div class="save-bar"><button type="button" class="btn primary big" id="btnSaveSettings" style="max-width:320px">💾 설정 저장 (소비자 앱 즉시 반영)</button>' +
      '<span style="font-size:.84rem;color:var(--muted);font-weight:600">저장하면 소비자 호출 화면의 요금·포인트가 즉시 바뀝니다.</span></div>';

    html += '<div class="set-card">' +
      '<div class="set-head"><h2>🔒 관리자 비밀번호 변경</h2></div>' +
      '<div class="grid3">' +
      '<label class="field"><span>현재 비밀번호</span><input id="f_adminCur" type="password" autocomplete="off"></label>' +
      '<label class="field"><span>새 비밀번호 (4자 이상)</span><input id="f_adminNew" type="password" autocomplete="off"></label>' +
      '<label class="field"><span>새 비밀번호 확인</span><input id="f_adminNew2" type="password" autocomplete="off"></label>' +
      '</div>' +
      '<div class="save-bar" style="margin-bottom:0"><button type="button" class="btn ghost" id="btnChangeAdminPin">비밀번호 변경</button>' +
      '<span style="font-size:.84rem;color:var(--muted);font-weight:600">기본값 moaon1900 · 출시 전 반드시 변경하세요.</span></div>' +
      '</div>';

    $('atab-settings').innerHTML = html;
    ['logi', 'callmanner'].forEach(updatePreview);
    $('atab-settings').addEventListener('input', onSettingsInput);
    $('atab-settings').addEventListener('change', onSettingsInput);
    $('atab-settings').addEventListener('click', onSettingsClick);
    $('btnSaveSettings').addEventListener('click', saveSettings);
    $('btnChangeAdminPin').addEventListener('click', changeAdminPin);
  }

  function onSettingsInput(e) {
    var card = e.target.closest ? e.target.closest('[data-setcard]') : null;
    if (card) updatePreview(card.getAttribute('data-setcard'));
  }

  function onSettingsClick(e) {
    var b = e.target.closest ? e.target.closest('[data-sact]') : null;
    if (!b) return;
    var card = b.closest('[data-setcard]'); if (!card) return;
    var ch = card.getAttribute('data-setcard');
    var act = b.getAttribute('data-sact');
    var tiers = readTiers(ch);
    if (act === 'addTier') {
      var last = tiers.length ? tiers[tiers.length - 1] : { upToKm: 0, fare: 0 };
      tiers.push({ upToKm: Number(last.upToKm) + 5, fare: Number(last.fare) + 3000 });
    } else if (act === 'delTier') {
      var rows = Array.prototype.slice.call(card.querySelectorAll('#f_' + ch + '_tiers .tier-row'));
      var idx = rows.indexOf(b.closest('.tier-row'));
      if (idx >= 0) tiers.splice(idx, 1);
    } else return;
    $('f_' + ch + '_tiers').innerHTML = tiers.map(tierRowHtml).join('');
    updatePreview(ch);
  }

  function readTiers(ch) {
    var box = $('f_' + ch + '_tiers'); if (!box) return [];
    return Array.prototype.slice.call(box.querySelectorAll('.tier-row')).map(function (row) {
      return {
        upToKm: Number(row.querySelector('[data-tier-km]').value) || 0,
        fare: Number(row.querySelector('[data-tier-fare]').value) || 0
      };
    }).filter(function (t) { return t.upToKm > 0; }).sort(function (a, b) { return a.upToKm - b.upToKm; });
  }

  function readChannelDraft(ch) {
    var p = 'f_' + ch + '_';
    function v(id) { var el = $(p + id); return el ? el.value : ''; }
    function n(id) { return Math.round(Number(v(id)) || 0); }
    return {
      enabled: $(p + 'enabled') ? $(p + 'enabled').checked : true,
      vendorCode: v('vendorCode').trim(),
      mode: v('mode') || 'test',
      endpoint: v('endpoint').trim(),
      headerName: v('headerName').trim() || 'Authorization',
      authKey: $(p + 'authKey') ? v('authKey') : '',
      authKeyClear: $(p + 'authKey_clear') ? $(p + 'authKey_clear').checked : false,
      fareMode: v('fareMode') || 'tier',
      baseFare: n('baseFare'), perKm: n('perKm'), viaFee: n('viaFee'),
      nightPct: Math.max(0, Math.min(100, n('nightPct'))),
      nightFrom: v('nightFrom') || '22:00', nightTo: v('nightTo') || '06:00',
      tiers: readTiers(ch)
    };
  }

  function updatePreview(ch) {
    var box = $(('f_' + ch + '_preview')); if (!box) return;
    var d = readChannelDraft(ch);
    var noon = new Date(); noon.setHours(13, 0, 0, 0);
    var night = new Date(); night.setHours(23, 30, 0, 0);
    var a = B.calcChannelFare(d, { distanceKm: 7, viaCount: 1, at: noon });
    var b = B.calcChannelFare(d, { distanceKm: 7, viaCount: 1, at: night });
    box.innerHTML = '📐 미리보기 — 도착지 약 7km · 경유 1곳 기준: 낮 <b>' + B.won(a.total) + '</b> (구간 ' + B.won(a.base) + ' + 경유 ' + B.won(a.via) + ') / 심야(' + B.esc(d.nightFrom) + '~' + B.esc(d.nightTo) + ', ' + d.nightPct + '%) <b>' + B.won(b.total) + '</b>' +
      '<br>현재 시각 기준 이 설정으로 계산되는 금액: 7km · 경유 1곳 → <b>' + B.won(B.calcChannelFare(d, { distanceKm: 7, viaCount: 1, at: new Date() }).total) + '</b>' +
      (d.fareMode === 'tier' ? '' : ' · [기본요금+km당] 방식은 기본요금 ' + B.won(d.baseFare) + ' + 3km 초과분 × ' + B.won(d.perKm));
  }

  function saveSettings() {
    var cfg = B.loadConfig();
    ['logi', 'callmanner'].forEach(function (ch) {
      var d = readChannelDraft(ch);
      var c = cfg[ch];
      c.enabled = d.enabled;
      c.vendorCode = d.vendorCode;
      c.mode = d.mode;
      c.endpoint = d.endpoint;
      c.headerName = d.headerName;
      if (d.authKeyClear) c.authKey = '';
      else if (d.authKey) c.authKey = d.authKey;
      c.fareMode = d.fareMode;
      c.baseFare = Math.max(0, d.baseFare);
      c.perKm = Math.max(0, d.perKm);
      c.viaFee = Math.max(0, d.viaFee);
      c.nightPct = d.nightPct;
      c.nightFrom = d.nightFrom;
      c.nightTo = d.nightTo;
      if (d.tiers.length) c.tiers = d.tiers;
    });
    cfg.earnPoints = Math.max(0, Math.round(Number($('f_earnPoints').value) || 0));
    cfg.contactPhone = $('f_contactPhone').value.trim();
    if (!B.saveConfig(cfg)) { toast('저장에 실패했습니다. 브라우저 저장 공간을 확인해 주세요.'); return; }
    toast('설정이 저장되었습니다. 소비자 앱 호출 화면에 즉시 반영됩니다.');
    state.settingsBuilt = false;
    renderSettings(); state.settingsBuilt = true;
  }

  function changeAdminPin() {
    var cfg = B.loadConfig();
    var cur = $('f_adminCur').value, n1 = $('f_adminNew').value, n2 = $('f_adminNew2').value;
    if (cur !== String(cfg.adminPin)) { toast('현재 관리자 비밀번호가 맞지 않습니다.'); return; }
    if (!n1 || n1.length < 4) { toast('새 비밀번호는 4자 이상으로 정해 주세요.'); return; }
    if (n1 !== n2) { toast('새 비밀번호가 서로 다릅니다.'); return; }
    cfg.adminPin = n1;
    B.saveConfig(cfg);
    toast('관리자 비밀번호가 변경되었습니다. 다음 로그인부터 새 비밀번호를 사용하세요.');
    $('f_adminCur').value = ''; $('f_adminNew').value = ''; $('f_adminNew2').value = '';
  }

  /* ============================ 회원·포인트 ============================ */
  function renderMembers() {
    var users = allUsers();
    var html = '<h2 class="atab-title">👥 회원 · 포인트 관리</h2>' +
      '<div class="atab-sub">회원별 보유 포인트·누적 적립·이용 횟수를 확인하고, 수동 포인트 지급/차감(사유 필수)을 처리합니다. 처리 결과는 회원의 포인트 내역에 즉시 기록됩니다.</div>';
    if (!users.length) {
      html += '<div class="card"><div class="empty">아직 가입한 회원이 없습니다.</div></div>';
      $('atab-members').innerHTML = html; return;
    }
    users.forEach(function (u) {
      var ledger = Array.isArray(u.ledger) ? u.ledger : [];
      html += '<div class="member-card" data-member="' + B.esc(u.phone) + '">' +
        '<div class="mc-top"><span class="mc-name">' + B.esc(u.name) + '</span>' + (u.demo ? '<span class="badge gold">데모 체험</span>' : '<span class="badge info">실회원</span>') +
        '<span class="mc-phone">' + B.esc(u.phone) + '</span>' +
        '<span class="badge ok" style="margin-left:auto">보유 ' + B.num(u.points) + 'P</span></div>' +
        '<div class="mc-stats"><span>누적 적립 <b>' + B.num(u.totalEarned || 0) + 'P</b></span><span>누적 사용 <b>' + B.num(u.totalUsed || 0) + 'P</b></span>' +
        '<span>이용 횟수 <b>' + (u.totalCalls || 0) + '회</b></span><span>가입 ' + B.fmtFullDateTime(u.createdAt).slice(0, 10) + '</span>' +
        '<span>우리집 <b>' + (u.home && u.home.address ? B.esc(shortAddr(u.home.address)) : '미등록') + '</b></span><span>자주 가는 곳 <b>' + ((u.favorites || []).length) + '곳</b></span></div>' +
        '<div class="cc-actions">' +
        '<button type="button" class="btn ghost small" data-mact="adjust" data-phone="' + B.esc(u.phone) + '">💰 포인트 지급 / 차감</button>' +
        '<button type="button" class="btn ghost small" data-mact="ledger" data-phone="' + B.esc(u.phone) + '">📜 포인트 내역 ' + ledger.length + '건</button>' +
        '</div>';

      if (state.openMemberForm === u.phone) {
        html += '<div class="mc-form" data-form-phone="' + B.esc(u.phone) + '">' +
          '<label class="field"><span>구분</span><select class="adj-type"><option value="admin_add">지급 (+)</option><option value="admin_sub">차감 (−)</option></select></label>' +
          '<label class="field"><span>금액 (원)</span><input class="adj-amount" type="number" min="1" step="100" placeholder="예: 1000"></label>' +
          '<label class="field" style="flex:2;min-width:180px"><span>사유 (필수)</span><input class="adj-reason" type="text" maxlength="60" placeholder="예: 이벤트 보상 / 오적립 차감"></label>' +
          '<button type="button" class="btn primary small" data-mact="apply" data-phone="' + B.esc(u.phone) + '">적용</button>' +
          '<button type="button" class="btn ghost small" data-mact="close" data-phone="' + B.esc(u.phone) + '">닫기</button>' +
          '</div>';
      }
      if (state.openMemberLedger === u.phone) {
        html += '<div class="ledger-mini">';
        if (!ledger.length) html += '<div style="color:var(--sub);font-weight:600">포인트 내역이 없습니다.</div>';
        ledger.forEach(function (r) {
          var meta = B.LEDGER_LABEL[r.type] || { label: r.type };
          html += '<div class="lm-row"><span>' + B.fmtFullDateTime(r.at) + ' · ' + B.esc(r.memo || meta.label) + ' <span class="badge muted">' + B.esc(meta.label) + '</span>' + (r.callId ? ' · ' + B.esc(r.callId) : '') + '</span>' +
            '<span class="' + (r.amount >= 0 ? 'amount-plus' : 'amount-minus') + '">' + (r.amount >= 0 ? '+' : '-') + B.won(Math.abs(r.amount)) + ' (잔액 ' + B.num(r.balanceAfter) + 'P)</span></div>';
        });
        html += '</div>';
      }
      html += '</div>';
    });
    $('atab-members').innerHTML = html;
  }

  function applyMemberAdjust(phone) {
    var card = document.querySelector('.member-card[data-member="' + phone + '"]');
    if (!card) return;
    var form = card.querySelector('.mc-form');
    var type = form.querySelector('.adj-type').value;
    var amount = Math.floor(Number(form.querySelector('.adj-amount').value) || 0);
    var reason = form.querySelector('.adj-reason').value.trim();
    if (!(amount > 0)) { toast('금액을 1원 이상 입력해 주세요.'); return; }
    if (!reason) { toast('사유를 반드시 입력해 주세요.'); return; }
    var users = B.loadUsers();
    var u = users[phone]; if (!u) return;
    if (type === 'admin_sub' && amount > (Number(u.points) || 0)) { toast('보유 포인트(' + B.won(u.points) + ')보다 많이 차감할 수 없습니다.'); return; }
    B.applyLedger(u, { type: type, amount: type === 'admin_add' ? amount : -amount, memo: reason + ' (관리자)' });
    B.saveUsers(users);
    toast('포인트 ' + (type === 'admin_add' ? '지급 +' : '차감 −') + B.won(amount) + ' 처리 완료 · 회원 내역에 기록되었습니다.');
    state.openMemberForm = null;
    renderMembers();
  }

  /* ============================ 이벤트 바인딩 ============================ */
  function bind() {
    $('btnAdminLogin').addEventListener('click', tryLogin);
    $('adminPinInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') tryLogin(); });
    $('btnAdminLogout').addEventListener('click', logout);

    document.querySelectorAll('.ah-tabs button').forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-atab')); });
    });

    $('adlgCancel').addEventListener('click', closeADialog);
    $('adminDialog').addEventListener('click', function (e) { if (e.target === $('adminDialog')) closeADialog(); });
    $('adlgOk').addEventListener('click', function () {
      var cb = state.dlgCb;
      $('adminDialog').hidden = true; state.dlgCb = null;
      if (cb) cb();
    });

    $('atab-dash').addEventListener('click', function (e) {
      var b = e.target.closest('[data-go-call]'); if (!b) return;
      state.filter = 'all'; state.openPayload = b.getAttribute('data-go-call');
      switchTab('calls');
    });

    $('atab-calls').addEventListener('click', function (e) {
      var f = e.target.closest('[data-filter]');
      if (f) { state.filter = f.getAttribute('data-filter'); renderCalls(); return; }
      var b = e.target.closest('[data-cact]'); if (!b) return;
      var card = b.closest('[data-call]'); if (!card) return;
      var id = card.getAttribute('data-call');
      var act = b.getAttribute('data-cact');
      if (act === 'assign') adminAssign(id);
      else if (act === 'driving') adminSetStatus(id, 'driving');
      else if (act === 'done') adminSetStatus(id, 'done');
      else if (act === 'driverCancel') adminDriverCancel(id);
      else if (act === 'finalCancel') adminFinalCancel(id);
      else if (act === 'copy') adminCopySummary(id);
      else if (act === 'copyPayload') {
        var cc = findCall(id); if (!cc) return;
        var cfg = B.loadConfig(); var chs = B.channelsForChannel(cc.channel, cfg); var po = {};
        chs.forEach(function (ch) { po[ch] = (cc.payloads && cc.payloads[ch]) ? cc.payloads[ch] : B.buildChannelPayload(cc, ch, cfg); });
        copyText(JSON.stringify(po, null, 2)).then(function (ok) { toast(ok ? 'JSON 페이로드가 복사되었습니다.' : '복사가 차단되었습니다.'); });
      }
      else if (act === 'payload') { state.openPayload = state.openPayload === id ? null : id; renderCalls(); }
    });

    $('atab-members').addEventListener('click', function (e) {
      var b = e.target.closest('[data-mact]'); if (!b) return;
      var act = b.getAttribute('data-mact');
      var phone = b.getAttribute('data-phone');
      if (act === 'adjust') { state.openMemberForm = state.openMemberForm === phone ? null : phone; renderMembers(); }
      else if (act === 'ledger') { state.openMemberLedger = state.openMemberLedger === phone ? null : phone; renderMembers(); }
      else if (act === 'apply') applyMemberAdjust(phone);
      else if (act === 'close') { state.openMemberForm = null; renderMembers(); }
    });

    window.addEventListener('storage', function () { if (isAuthed() && state.atab !== 'settings') renderCurrent(); });
  }

  function startPolling() {
    if (startPolling._started) return;
    startPolling._started = true;
    setInterval(function () {
      if (!isAuthed()) return;
      if (state.atab === 'settings') return;
      if (state.atab === 'members') {
        var ae = document.activeElement;
        if (ae && ae.closest && ae.closest('#atab-members') && /INPUT|SELECT|TEXTAREA/.test(ae.tagName)) return;
      }
      if (!$('adminDialog') || $('adminDialog').hidden) renderCurrent();
    }, 2000);
  }

  function boot() {
    bind();
    if (isAuthed()) showAdmin();
    else { $('adminLogin').hidden = false; $('adminApp').hidden = true; $('adminPinInput').focus(); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
