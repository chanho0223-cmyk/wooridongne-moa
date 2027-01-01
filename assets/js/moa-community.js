/*!
 * 우리동네 모아 v5.7 — 💬 동네생활 (당근 '동네생활' 스타일의 가벼운 동네 커뮤니티)
 * ---------------------------------------------------------------------------
 *  - 저장소 어댑터: window.MoaCommunityStore  (localStorage 우선 · 추후 Firestore 어댑터로 교체 가능)
 *  - 소비자 UI   : window.MoaCommunity        (view / homeCta / 클릭·변경 이벤트 위임)
 *  - 설정        : window.MOA_COMMUNITY_CONFIG = { prefix:'moa_' | 'moa_test_', test, seed, ui }
 *
 *  저장 키 (본판)   : moa_community_v1 · moa_community_blocks_v1 · moa_community_reports_v1
 *  저장 키 (/test/): moa_test_community_v1 · moa_test_community_blocks_v1 · moa_test_community_reports_v1
 *
 *  moa_community_v1 = { v:1, uid:'내 기기 식별자', nick:'최근 닉네임', posts:[ ... ] }
 *  게시글 = { id, cat, title, body, region, photo, shopId, shopName,
 *             authorId, authorName, authorRole('owner'|'guest'), createdAt, updatedAt,
 *             likes:[uid...], comments:[{id, authorId, authorName, authorRole, body, createdAt, hidden}],
 *             status('visible'|'hidden'), pinned:false }
 *  신고   = { id, targetType('post'|'comment'), targetId, postId, commentId, reason, memo,
 *             reporterId, reporterName, reportedAuthorId, reportedName,
 *             snapshotTitle, snapshotBody, createdAt, status('open'|'hidden'|'restored'|'deleted'), handledAt }
 *  차단   = [ { uid, name, at } ]
 * ---------------------------------------------------------------------------
 */
(function () {
  'use strict';

  var CFG = { prefix: 'moa_', test: false, seed: false, ui: true, homeHref: '#home', homeLabel: '홈' };
  try { if (window.MOA_COMMUNITY_CONFIG) Object.assign(CFG, window.MOA_COMMUNITY_CONFIG); } catch (e) {}
  var ls = null;
  try { ls = window.localStorage; } catch (e) {}

  var P = CFG.prefix;
  var KEYS = {
    state: P + 'community_v1',
    blocks: P + 'community_blocks_v1',
    reports: P + 'community_reports_v1'
  };
  var AREA_KEY = P + 'area_pick_v1';
  var ROLE_KEY = P + 'role';
  var OWNER_KEY = P + 'owner_store_id';

  var CATS = [
    { key: 'food', label: '맛집', emoji: '🍜' },
    { key: 'deal', label: '할인소식', emoji: '🏷️' },
    { key: 'ask', label: '동네질문', emoji: '❓' },
    { key: 'review', label: '방문후기', emoji: '📸' }
  ];
  var REPORT_REASONS = ['스팸·홍보', '욕설·비방', '허위정보', '부적절한 내용', '기타'];

  /* ======================= 공통 유틸 ======================= */
  function catDef(key) {
    for (var i = 0; i < CATS.length; i++) if (CATS[i].key === key) return CATS[i];
    return { key: key || 'food', label: '이야기', emoji: '💬' };
  }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function nowIso() { return new Date().toISOString(); }
  function genId(pfx) { return pfx + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function safeParse(raw, fb) { try { var v = JSON.parse(raw); return (v == null) ? fb : v; } catch (e) { return fb; } }
  function clip(s, n) {
    s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, Math.max(1, n - 1)) + '…' : s;
  }
  function timeLabel(iso) {
    var t = Date.parse(iso || '');
    if (!t) return '';
    var diff = Date.now() - t;
    if (diff < 60000) return '방금 전';
    if (diff < 3600000) return Math.floor(diff / 60000) + '분 전';
    if (diff < 86400000) return Math.floor(diff / 3600000) + '시간 전';
    if (diff < 172800000) return '어제';
    var d = new Date(t), p = function (n) { return String(n).padStart(2, '0'); };
    return (d.getMonth() + 1) + '.' + p(d.getDate());
  }
  function hostToast(msg) {
    try { if (typeof window.showToast === 'function') { window.showToast(msg); return; } } catch (e) {}
    try { console.log('[동네생활] ' + msg); } catch (e) {}
  }
  function getShops() {
    /* 소비자앱: 최상위 const shops=[...] (전역 어휘 스코프) · 없으면 window.shops */
    try { if (typeof shops !== 'undefined' && Array.isArray(shops)) return shops; } catch (e) {}
    try { if (Array.isArray(window.shops)) return window.shops; } catch (e) {}
    return [];
  }
  function rerender(focusSel) {
    try {
      if (typeof window.refreshInPlace === 'function') window.refreshInPlace();
      else window.dispatchEvent(new Event('hashchange'));
    } catch (e) {}
    if (focusSel) {
      setTimeout(function () {
        try { var el = document.querySelector(focusSel); if (el) el.focus({ preventScroll: true }); } catch (e) {}
      }, 80);
    }
  }

  /* ======================= 저장소 어댑터 (MoaCommunityStore) ======================= */
  function readRawState() {
    var st = safeParse(ls && ls.getItem(KEYS.state), null);
    if (!st || typeof st !== 'object' || Array.isArray(st)) return null;
    if (!Array.isArray(st.posts)) st.posts = [];
    return st;
  }
  function writeState(st) {
    try { ls.setItem(KEYS.state, JSON.stringify(st)); return true; } catch (e) { return false; }
  }
  function readState() {
    var st = readRawState();
    if (!st) {
      /* 첫 방문 — (/test/ 미러에서만) [테스트] 표기 샘플 글로 시작 */
      st = { v: 1, uid: genId('u'), nick: '', posts: [] };
      if (CFG.seed && Array.isArray(window.MOA_COMMUNITY_SEED)) {
        try { st.posts = JSON.parse(JSON.stringify(window.MOA_COMMUNITY_SEED)); } catch (e) { st.posts = []; }
      }
      writeState(st);
      return st;
    }
    if (!st.uid) { st.uid = genId('u'); writeState(st); }
    return st;
  }
  function peekState() { return readRawState(); }

  function readBlocks() {
    var a = safeParse(ls && ls.getItem(KEYS.blocks), []);
    return Array.isArray(a) ? a.filter(function (b) { return b && b.uid; }) : [];
  }
  function writeBlocks(list) {
    try { ls.setItem(KEYS.blocks, JSON.stringify(list || [])); return true; } catch (e) { return false; }
  }
  function readReports() {
    var a = safeParse(ls && ls.getItem(KEYS.reports), []);
    return Array.isArray(a) ? a.filter(function (r) { return r && r.id; }) : [];
  }
  function writeReports(list) {
    try { ls.setItem(KEYS.reports, JSON.stringify(list || [])); return true; } catch (e) { return false; }
  }

  function isBlockedUid(authorId, blocks) {
    blocks = blocks || readBlocks();
    for (var i = 0; i < blocks.length; i++) if (String(blocks[i].uid) === String(authorId)) return true;
    return false;
  }
  function myOpenReportTargets(meUid) {
    var out = {};
    meUid = meUid || readState().uid;
    readReports().forEach(function (r) {
      if (String(r.reporterId) === String(meUid) && (r.status || 'open') === 'open') out[String(r.targetId)] = true;
    });
    return out;
  }
  function currentArea() {
    try { return String(ls.getItem(AREA_KEY) || '').trim(); } catch (e) { return ''; }
  }
  function normRegion(s) { return String(s || '').replace(/\s+/g, ''); }
  function regionMatch(postRegion, area) {
    var pr = normRegion(postRegion), ar = normRegion(area);
    if (!ar) return true;
    if (!pr || String(postRegion).trim() === '전체 동네') return true; /* 동네 미지정 글은 전체 동네에 노출 */
    return pr.indexOf(ar) >= 0 || (pr.length >= 2 && ar.indexOf(pr) >= 0);
  }
  function myRole() {
    try { return (ls.getItem(ROLE_KEY) === 'owner' && ls.getItem(OWNER_KEY)) ? 'owner' : 'guest'; } catch (e) { return 'guest'; }
  }
  function memberName() {
    try {
      var id = ls.getItem(P + 'member_id');
      if (!id) return '';
      var db = safeParse(ls.getItem(P + 'local_db_v7'), {});
      var arr = (db && Array.isArray(db.members)) ? db.members : [];
      for (var i = 0; i < arr.length; i++) if (arr[i] && String(arr[i].id) === String(id)) return String(arr[i].name || '');
      return '';
    } catch (e) { return ''; }
  }
  function roleLabel(role) { return role === 'owner' ? '사장님' : '손님'; }

  function mutatePost(id, fn) {
    var st = readState();
    for (var i = 0; i < st.posts.length; i++) {
      if (String(st.posts[i].id) === String(id)) {
        fn(st.posts[i], st);
        if (!writeState(st)) return null;
        return st.posts[i];
      }
    }
    return null;
  }

  /* ======================= 📊 투표 ======================= */
  function pollClosed(poll) {
    return !!(poll && poll.closesAt && Date.parse(poll.closesAt) <= Date.now());
  }
  function pollQuestion(post) {
    var q = post && post.poll ? String(post.poll.question || '').trim() : '';
    if (q) return q;
    var t = String((post && post.title) || '').trim();
    if (t) return t;
    return clip((post && post.body) || '', 50) || '투표';
  }
  function pollMyVotes(poll, uid) {
    if (!poll || !poll.votes || typeof poll.votes !== 'object') return [];
    var arr = poll.votes[uid];
    return Array.isArray(arr) ? arr.slice() : [];
  }
  function pollTally(poll) {
    var counts = {}, voters = 0, totalVotes = 0;
    var opts = (poll && Array.isArray(poll.options)) ? poll.options : [];
    opts.forEach(function (o) { counts[o.id] = 0; });
    var votes = (poll && poll.votes && typeof poll.votes === 'object') ? poll.votes : {};
    Object.keys(votes).forEach(function (uid) {
      var arr = votes[uid]; if (!Array.isArray(arr)) arr = arr ? [arr] : [];
      var seen = false;
      arr.forEach(function (oid) {
        if (Object.prototype.hasOwnProperty.call(counts, String(oid))) { counts[oid]++; totalVotes++; seen = true; }
      });
      if (seen) voters++;
    });
    var pct = {};
    opts.forEach(function (o) { pct[o.id] = voters > 0 ? Math.round(counts[o.id] / voters * 100) : 0; });
    return { counts: counts, pct: pct, voters: voters, totalVotes: totalVotes };
  }
  function pollLeftLabel(poll) {
    if (!poll || !poll.closesAt) return '';
    var t = Date.parse(poll.closesAt); if (!t) return '';
    var diff = t - Date.now();
    if (diff <= 0) return '마감됨';
    if (diff < 3600000) return '곧 마감';
    if (diff < 86400000) return Math.floor(diff / 3600000) + '시간 남음';
    return Math.ceil(diff / 86400000) + '일 남음';
  }
  function pollBlockHtml(p, meUid) {
    var poll = p ? p.poll : null;
    if (!poll || !Array.isArray(poll.options) || !poll.options.length) return '';
    var closed = pollClosed(poll);
    var my = pollMyVotes(poll, meUid);
    var voted = my.length > 0;
    var showRes = voted || closed;
    var t = pollTally(poll);
    var pid = esc(p.id);
    var left = pollLeftLabel(poll);
    var optsHtml = poll.options.map(function (o) {
      var picked = my.indexOf(o.id) >= 0;
      if (showRes) {
        var pct = t.pct[o.id] || 0;
        var n = t.counts[o.id] || 0;
        return '<button type="button" class="cc-poll-opt res' + (picked ? ' picked' : '') + (closed ? ' closed' : '') + '" data-cc-act="vote" data-post="' + pid + '" data-opt="' + esc(o.id) + '" aria-pressed="' + picked + '"' + (closed ? ' disabled' : '') + '>' +
          '<span class="cc-poll-fill" style="width:' + pct + '%"></span>' +
          '<span class="cc-poll-label">' + (picked ? '<span class="cc-poll-check" aria-label="내 선택">✓</span>' : '') + esc(o.text) + '</span>' +
          '<span class="cc-poll-num"><b>' + pct + '%</b><small>' + n + '표</small></span>' +
        '</button>';
      }
      return '<button type="button" class="cc-poll-opt" data-cc-act="vote" data-post="' + pid + '" data-opt="' + esc(o.id) + '" aria-pressed="false">' +
        '<span class="cc-poll-label">' + esc(o.text) + '</span><span class="cc-poll-pick" aria-hidden="true">선택</span></button>';
    }).join('');
    var foot = '';
    if (voted && !closed) {
      var myTexts = poll.options.filter(function (o) { return my.indexOf(o.id) >= 0; }).map(function (o) { return o.text; }).join(', ');
      foot = '<div class="cc-poll-foot"><span class="cc-poll-my">내 선택 · <b>' + esc(myTexts) + '</b></span>' +
        '<button type="button" class="cc-poll-cancel" data-cc-act="vote-cancel" data-post="' + pid + '">↩ 투표 취소</button></div>';
    } else if (closed) {
      foot = '<div class="cc-poll-foot"><span class="cc-poll-note">마감된 투표예요 · 결과만 볼 수 있어요</span></div>';
    } else if (poll.multi) {
      foot = '<div class="cc-poll-foot"><span class="cc-poll-note">복수 선택 가능 · 여러 개를 고를 수 있어요</span></div>';
    }
    return '<div class="cc-poll" id="ccPollBox-' + pid + '" data-poll-post="' + pid + '" data-poll-closed="' + closed + '">' +
      '<div class="cc-poll-head"><span class="cc-poll-ico" aria-hidden="true">📊</span><b class="cc-poll-q">' + esc(pollQuestion(p)) + '</b></div>' +
      '<div class="cc-poll-meta">' + (closed ? '<span class="cc-badge closed">⏱ 마감됨</span>' : (left ? '<span class="cc-poll-left">⏱ ' + esc(left) + '</span>' : '')) +
        '<span class="cc-poll-voters">👥 <b>' + t.voters + '명 참여</b></span>' + (poll.multi ? '<span>· 복수 선택</span>' : '') + '</div>' +
      optsHtml + foot +
    '</div>';
  }

  var Store = {
    keys: KEYS,
    config: CFG,
    cats: CATS,
    reasons: REPORT_REASONS,
    state: readState,
    peek: peekState,
    save: writeState,
    me: function () { var st = readState(); return { uid: st.uid, nick: st.nick || '', role: myRole() }; },
    setNick: function (n) { var st = readState(); st.nick = String(n || '').slice(0, 16); writeState(st); return st.nick; },
    defaultNick: function () { var st = readState(); return st.nick || memberName() || ''; },
    memberName: memberName,
    myRole: myRole,
    currentArea: currentArea,
    regionMatch: regionMatch,
    posts: function () { return readState().posts; },
    post: function (id) {
      var arr = readState().posts;
      for (var i = 0; i < arr.length; i++) if (String(arr[i].id) === String(id)) return arr[i];
      return null;
    },
    addPost: function (post) {
      var st = readState();
      st.posts.unshift(post);
      if (!writeState(st)) { st.posts.shift(); return false; }
      return true;
    },
    updatePost: function (id, patch) {
      return mutatePost(id, function (p) { Object.keys(patch || {}).forEach(function (k) { p[k] = patch[k]; }); p.updatedAt = nowIso(); });
    },
    removePost: function (id) {
      var st = readState();
      var before = st.posts.length;
      st.posts = st.posts.filter(function (p) { return String(p.id) !== String(id); });
      if (st.posts.length === before) return true;
      return writeState(st);
    },
    toggleLike: function (postId, uid) {
      var st = readState(); uid = uid || st.uid;
      var p = null;
      for (var i = 0; i < st.posts.length; i++) if (String(st.posts[i].id) === String(postId)) { p = st.posts[i]; break; }
      if (!p) return null;
      if (!Array.isArray(p.likes)) p.likes = [];
      var at = -1;
      for (var k = 0; k < p.likes.length; k++) if (String(p.likes[k]) === String(uid)) { at = k; break; }
      if (at >= 0) p.likes.splice(at, 1); else p.likes.push(uid);
      if (!writeState(st)) return null;
      return p.likes.length;
    },
    addComment: function (postId, c) {
      var post = mutatePost(postId, function (p) {
        if (!Array.isArray(p.comments)) p.comments = [];
        p.comments.push(c);
      });
      return post ? c : null;
    },
    removeComment: function (postId, cid) {
      var post = mutatePost(postId, function (p) {
        p.comments = (p.comments || []).filter(function (c) { return String(c.id) !== String(cid); });
      });
      return !!post;
    },
    addReport: function (r) {
      var list = readReports();
      list.unshift(r);
      return writeReports(list);
    },
    updateReport: function (id, patch) {
      var list = readReports();
      var hit = null;
      list.forEach(function (r) { if (String(r.id) === String(id)) { hit = r; Object.keys(patch || {}).forEach(function (k) { r[k] = patch[k]; }); } });
      if (!hit) return null;
      return writeReports(list) ? hit : null;
    },
    reports: readReports,
    blocks: readBlocks,
    isBlocked: function (uid) { return isBlockedUid(uid); },
    blockAuthor: function (uid, name) {
      var st = readState();
      if (!uid || String(uid) === String(st.uid)) return false;
      var list = readBlocks();
      if (!list.some(function (b) { return String(b.uid) === String(uid); })) {
        list.push({ uid: String(uid), name: String(name || '이웃'), at: nowIso() });
      }
      return writeBlocks(list);
    },
    unblock: function (uid) { return writeBlocks(readBlocks().filter(function (b) { return String(b.uid) !== String(uid); })); },
    /* ---- 📊 투표: 브라우저 사용자 ID(uid) 기준 1인 1표(또는 복수) 저장 ---- */
    vote: function (postId, optId, uid) {
      var st = readState(); uid = uid || st.uid;
      var p = null;
      for (var i = 0; i < st.posts.length; i++) if (String(st.posts[i].id) === String(postId)) { p = st.posts[i]; break; }
      if (!p || !p.poll) return { ok: false, reason: 'no_poll' };
      var poll = p.poll;
      if (pollClosed(poll)) return { ok: false, reason: 'closed' };
      var opt = null;
      (poll.options || []).forEach(function (o) { if (String(o.id) === String(optId)) opt = o; });
      if (!opt) return { ok: false, reason: 'no_option' };
      if (!poll.votes || typeof poll.votes !== 'object') poll.votes = {};
      var cur = pollMyVotes(poll, uid);
      var cancelled = false;
      if (poll.multi) {
        var at = cur.indexOf(opt.id);
        if (at >= 0) { cur.splice(at, 1); cancelled = true; } else cur.push(opt.id);
      } else {
        if (cur.length === 1 && String(cur[0]) === String(opt.id)) { cur = []; cancelled = true; }
        else cur = [opt.id];
      }
      if (cur.length) poll.votes[uid] = cur; else delete poll.votes[uid];
      if (!writeState(st)) return { ok: false, reason: 'quota' };
      return { ok: true, cancelled: cancelled, my: cur, tally: pollTally(poll) };
    },
    cancelVote: function (postId, uid) {
      var st = readState(); uid = uid || st.uid;
      var p = null;
      for (var i = 0; i < st.posts.length; i++) if (String(st.posts[i].id) === String(postId)) { p = st.posts[i]; break; }
      if (!p || !p.poll || !p.poll.votes) return false;
      delete p.poll.votes[uid];
      return writeState(st);
    },
    pollTally: pollTally,
    pollClosed: pollClosed
  };

  /* ======================= 소비자 UI (MoaCommunity) ======================= */
  var sheet = null; /* { type:'write'|'menu'|'report'|'blocks'|'confirmDelete', ... } */

  function shopList() {
    var out = [];
    try {
      var arr = getShops();
      for (var i = 0; i < arr.length; i++) {
        var s = arr[i];
        if (s && s[0] != null) out.push({ id: String(s[0]), name: String(s[1] || ''), region: String(s[7] || s[3] || '') });
      }
    } catch (e) {}
    return out;
  }

  function roleBadge(role) {
    return role === 'owner'
      ? '<span class="cc-role owner">사장님</span>'
      : '<span class="cc-role guest">손님</span>';
  }

  /* ---------- 피드 ---------- */
  function buildHref(catKey, allOn) {
    var q = [];
    if (catKey && catKey !== 'all') q.push('cat=' + encodeURIComponent(catKey));
    if (allOn && currentArea()) q.push('all=1');
    return '#community' + (q.length ? '?' + q.join('&') : '');
  }

  function visibleComments(p, blocks, myRep) {
    return (Array.isArray(p.comments) ? p.comments : []).filter(function (c) {
      return !c.hidden && !isBlockedUid(c.authorId, blocks) && !myRep[String(c.id)];
    });
  }

  function postCard(p, meUid, blocks, myRep) {
    var c = catDef(p.cat);
    var cmts = visibleComments(p, blocks, myRep);
    var likes = Array.isArray(p.likes) ? p.likes : [];
    var liked = likes.indexOf(meUid) >= 0;
    var title = String(p.title || '').trim();
    var excerpt = clip(p.body || '', 110);
    return '<article class="cc-card" data-cc-act="open" data-id="' + esc(p.id) + '" tabindex="0" role="link" aria-label="' + esc(title || excerpt) + '">' +
      '<div class="cc-card-top">' +
        (p.pinned ? '<span class="cc-badge pin">📌 공지</span>' : '') +
        '<span class="cc-badge cat ' + esc(c.key) + '">' + c.emoji + ' ' + esc(c.label) + '</span>' +
        (p.poll ? '<span class="cc-badge poll">📊 투표</span>' : '') +
        (p.region ? '<span class="cc-meta cc-region-inline">📍 ' + esc(p.region) + '</span>' : '') +
      '</div>' +
      (title ? '<div class="cc-title">' + esc(title) + '</div>' : '') +
      '<p class="cc-body">' + esc(excerpt) + '</p>' +
      (p.photo ? '<div class="cc-photo"><img src="' + esc(p.photo) + '" alt="' + esc(title || '글 사진') + '" loading="lazy"></div>' : '') +
      pollBlockHtml(p, meUid) +
      '<div class="cc-author-row"><span class="cc-author">' + esc(p.authorName || '손님') + '</span>' + roleBadge(p.authorRole) +
        '<span class="cc-meta">· ' + esc(timeLabel(p.createdAt)) + '</span></div>' +
      '<div class="cc-foot">' +
        '<button type="button" class="cc-like' + (liked ? ' on' : '') + '" data-cc-act="like" data-id="' + esc(p.id) + '" aria-pressed="' + liked + '" aria-label="공감">👍 공감 <b>' + likes.length + '</b></button>' +
        '<span class="cc-cmt">💬 댓글 <b>' + cmts.length + '</b></span>' +
        '<button type="button" class="cc-more" data-cc-act="menu" data-type="post" data-id="' + esc(p.id) + '" aria-label="더보기 메뉴">⋯</button>' +
      '</div>' +
    '</article>';
  }

  function feedView(params) {
    var cat = String(params.get('cat') || 'all');
    if (cat !== 'all' && !CATS.some(function (c) { return c.key === cat; })) cat = 'all';
    var st = readState(), meUid = st.uid;
    var blocks = readBlocks(), myRep = myOpenReportTargets(meUid);
    var area = currentArea();
    var allDong = params.get('all') === '1' || !area;

    var baseAll = st.posts.filter(function (p) {
      return p && p.status !== 'removed' && p.status !== 'hidden' && !isBlockedUid(p.authorId, blocks) && !myRep[String(p.id)];
    });
    var scoped = baseAll.filter(function (p) { return allDong || regionMatch(p.region, area); });
    var counts = { all: scoped.length };
    CATS.forEach(function (c) { counts[c.key] = scoped.filter(function (p) { return p.cat === c.key; }).length; });

    var list = (cat === 'all' ? scoped : scoped.filter(function (p) { return p.cat === cat; })).slice().sort(function (a, b) {
      var pa = a.pinned ? 1 : 0, pb = b.pinned ? 1 : 0;
      if (pa !== pb) return pb - pa;
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

    var chips = '<div class="cc-cats" role="group" aria-label="말머리">' +
      '<a class="cc-cat' + (cat === 'all' ? ' on' : '') + '" data-cc-cat="all" href="' + buildHref('all', allDong) + '" aria-pressed="' + (cat === 'all') + '">전체 <b>' + counts.all + '</b></a>' +
      CATS.map(function (c) {
        return '<a class="cc-cat' + (cat === c.key ? ' on' : '') + '" data-cc-cat="' + c.key + '" href="' + buildHref(c.key, allDong) + '" aria-pressed="' + (cat === c.key) + '">' + c.emoji + ' ' + c.label + ' <b>' + counts[c.key] + '</b></a>';
      }).join('') +
    '</div>';

    var toggle = '';
    if (area) {
      toggle = allDong
        ? '<a class="cc-region-toggle" id="ccRegionToggle" href="' + buildHref(cat, false) + '">🏠 우리 동네만 보기</a>'
        : '<a class="cc-region-toggle on" id="ccRegionToggle" href="' + buildHref(cat, true) + '">🌏 전체 동네 보기</a>';
    }
    var hasRegions = (CFG.regionPicker !== false) && Array.isArray(window.MOA_KR_REGIONS) && window.MOA_KR_REGIONS.length > 0;
    var regionBadge = hasRegions
      ? '<button type="button" class="cc-region cc-region-pick" id="ccRegionBadge" data-cc-act="region-open" aria-haspopup="dialog" aria-label="동네 선택 · 현재 ' + esc(allDong ? '전체 동네' : area) + '"><span class="cc-region-txt">📍 ' + esc(allDong ? '전체 동네' : area) + '</span><span class="cc-region-caret" aria-hidden="true">▾</span></button>'
      : '<span class="cc-region" id="ccRegionBadge">📍 ' + esc(allDong ? '전체 동네' : area) + '</span>';
    var toolbar = '<div class="cc-toolbar">' + regionBadge + toggle +
      '<button type="button" class="cc-blockbtn" id="ccBlocksBtn" data-cc-act="blocks-open">🚫 차단 관리' + (blocks.length ? ' ' + blocks.length : '') + '</button>' +
    '</div>';

    var c = catDef(cat);
    var listHtml;
    if (list.length) {
      listHtml = '<div class="cc-list" id="ccFeed">' + list.map(function (p) { return postCard(p, meUid, blocks, myRep); }).join('') + '</div>';
    } else {
      var firstEver = !st.posts.some(function (p) { return p.status !== 'removed'; }) && !blocks.length;
      var html;
      if (firstEver) {
        html = '<div class="empty cc-empty" id="ccEmpty"><div class="empty-ico" aria-hidden="true">💬</div>' +
          '<strong>아직 동네생활에 글이 없어요.</strong>' +
          '<p>첫 글을 남겨 이웃과 소식을 나눠 보세요.<br>맛집 · 할인소식 · 동네질문 · 방문후기 무엇이든 좋아요.</p>' +
          '<button type="button" class="primary" id="ccFirstWrite" data-cc-act="new" style="max-width:260px;margin:12px auto 0">📝 첫 글 쓰기</button></div>';
      } else if (cat !== 'all') {
        html = '<div class="empty cc-empty" id="ccEmpty"><div class="empty-ico" aria-hidden="true">' + c.emoji + '</div>' +
          '<strong>‘' + esc(c.label) + '’ 말머리에는 아직 글이 없어요.</strong>' +
          '<p>첫 ‘' + esc(c.label) + '’ 글을 남겨 보세요.</p>' +
          '<button type="button" class="primary" data-cc-act="new" style="max-width:240px;margin:12px auto 0">📝 글쓰기</button>' +
          '<a class="secondary" href="' + buildHref('all', allDong) + '">전체 글 보기</a></div>';
      } else if (!allDong) {
        html = '<div class="empty cc-empty" id="ccEmpty"><div class="empty-ico" aria-hidden="true">📍</div>' +
          '<strong>' + esc(area) + '에는 아직 글이 없어요.</strong>' +
          '<p>다른 동네 글이나 전체 동네 글을 둘러보세요.</p>' +
          '<a class="secondary" id="ccShowAll" href="' + buildHref(cat, true) + '">🌏 전체 동네 글 보기</a>' +
          '<button type="button" class="primary" data-cc-act="new">📝 첫 글 남기기</button></div>';
      } else {
        html = '<div class="empty cc-empty" id="ccEmpty"><div class="empty-ico" aria-hidden="true">🙈</div>' +
          '<strong>지금은 보여줄 글이 없어요.</strong>' +
          '<p>신고했거나 차단한 작성자의 글은 내 화면에서 숨겨져요.<br>숨김 처리된 글일 수도 있어요.</p>' +
          '<button type="button" class="secondary" data-cc-act="blocks-open" style="max-width:240px;margin:12px auto 0">🚫 차단 관리</button>' +
          '<button type="button" class="primary" data-cc-act="new" style="max-width:240px;margin:8px auto 0">📝 새 글 쓰기</button></div>';
      }
      listHtml = html;
    }

    return backLink(CFG.homeHref || '#home', CFG.homeLabel || '홈') + heading('동네생활') +
      '<p class="cc-lead">이웃과 맛집 · 할인 소식, 동네 질문을 가볍게 나눠요.</p>' +
      toolbar + chips +
      '<button type="button" class="cc-write" id="ccWriteBtn" data-cc-act="new"><span aria-hidden="true">📝</span> 우리 동네 글쓰기</button>' +
      listHtml + sheetHtml();
  }

  /* ---------- 상세 ---------- */
  function shopLinkHtml(p) {
    if (!p.shopId && !p.shopName) return '';
    var s = null;
    try {
      var arr = getShops();
      for (var i = 0; i < arr.length; i++) if (String(arr[i][0]) === String(p.shopId)) { s = arr[i]; break; }
    } catch (e) {}
    var name = p.shopName || (s ? s[1] : p.shopId);
    if (s) return '<a class="cc-shoplink" id="ccShopLink" href="#shop/' + esc(s[0]) + '"><span aria-hidden="true">🏪</span> 매장 보기 · ' + esc(name) + '<span class="cc-shoplink-go">›</span></a>';
    return '<span class="cc-shoplink"><span aria-hidden="true">🏪</span> 매장 태그 · ' + esc(name) + '</span>';
  }

  function detailView(id, params) {
    var st = readState(), meUid = st.uid;
    var blocks = readBlocks(), myRep = myOpenReportTargets(meUid);
    var p = null;
    for (var i = 0; i < st.posts.length; i++) if (String(st.posts[i].id) === String(id)) { p = st.posts[i]; break; }

    var head = backLink('#community', '동네생활');
    if (!p || p.status === 'removed') {
      return head + heading('동네생활') +
        '<div class="empty cc-empty" id="ccNotFound"><div class="empty-ico" aria-hidden="true">🔎</div><strong>글을 찾을 수 없어요.</strong>' +
        '<p>이미 삭제되었거나 주소가 바뀌었어요.</p><a class="secondary" href="#community">동네생활로 가기</a></div>' + sheetHtml();
    }
    var mineHidden = p.status === 'hidden' || isBlockedUid(p.authorId, blocks) || myRep[String(p.id)];
    if (mineHidden) {
      return head + heading('동네생활') +
        '<div class="empty cc-empty" id="ccHiddenNotice"><div class="empty-ico" aria-hidden="true">🙈</div><strong>이 글은 내 화면에서 숨겨졌어요.</strong>' +
        '<p>신고했거나 차단한 작성자의 글이에요.</p><a class="secondary" href="#community">다른 동네 소식 보기</a></div>' + sheetHtml();
    }

    var c = catDef(p.cat);
    var cmts = visibleComments(p, blocks, myRep);
    var likes = Array.isArray(p.likes) ? p.likes : [];
    var liked = likes.indexOf(meUid) >= 0;
    var title = String(p.title || '').trim();
    var nick = st.nick || memberName() || '';
    var edited = p.updatedAt && p.updatedAt !== p.createdAt;

    var top = '<article class="cc-detail" id="ccDetail" data-post-id="' + esc(p.id) + '">' +
      '<div class="cc-card-top">' +
        (p.pinned ? '<span class="cc-badge pin">📌 공지</span>' : '') +
        '<span class="cc-badge cat ' + esc(c.key) + '">' + c.emoji + ' ' + esc(c.label) + '</span>' +
        (p.region ? '<span class="cc-meta cc-region-inline">📍 ' + esc(p.region) + '</span>' : '') +
      '</div>' +
      (title ? '<h1 class="cc-d-title">' + esc(title) + '</h1>' : heading('동네생활')) +
      '<div class="cc-author-row"><span class="cc-author">' + esc(p.authorName || '손님') + '</span>' + roleBadge(p.authorRole) +
        '<span class="cc-meta">· ' + esc(timeLabel(p.createdAt)) + (edited ? ' · 수정됨' : '') + '</span></div>' +
      '<div class="cc-d-body">' + esc(p.body || '') + '</div>' +
      (p.photo ? '<div class="cc-d-photo"><img src="' + esc(p.photo) + '" alt="' + esc(title || '글 사진') + '"></div>' : '') +
      shopLinkHtml(p) +
      pollBlockHtml(p, meUid) +
      '<div class="cc-actions">' +
        '<button type="button" class="cc-like' + (liked ? ' on' : '') + '" id="ccDetailLike" data-cc-act="like" data-id="' + esc(p.id) + '" aria-pressed="' + liked + '" aria-label="공감">👍 공감 <b>' + likes.length + '</b></button>' +
        '<span class="cc-cmt">💬 댓글 <b>' + cmts.length + '</b></span>' +
        '<button type="button" class="cc-more cc-more-lg" id="ccDetailMore" data-cc-act="menu" data-type="post" data-id="' + esc(p.id) + '" aria-label="글 메뉴 더보기">⋯</button>' +
      '</div>' +
    '</article>';

    var cmtHtml = '<section class="cc-cmt-sec" id="ccComments" aria-label="댓글">' +
      '<div class="cc-cmt-title">💬 댓글 <b>' + cmts.length + '</b></div>' +
      (cmts.length ? '<div class="cc-cmt-list">' + cmts.map(function (cm) {
        var isMine = String(cm.authorId) === String(meUid);
        return '<div class="cc-cmt-item" data-comment-id="' + esc(cm.id) + '">' +
          '<div class="cc-cmt-head"><b class="cc-author">' + esc(cm.authorName || '손님') + '</b>' + roleBadge(cm.authorRole) +
            '<span class="cc-meta">· ' + esc(timeLabel(cm.createdAt)) + '</span>' +
            '<button type="button" class="cc-more cc-more-sm" data-cc-act="menu" data-type="comment" data-id="' + esc(cm.id) + '" data-post="' + esc(p.id) + '" aria-label="댓글 메뉴 더보기">⋯</button>' +
          '</div>' +
          '<div class="cc-cmt-body">' + esc(cm.body || '') + '</div>' +
          (isMine ? '<div class="cc-cmt-mine"><button type="button" class="cc-cmt-del" data-cc-act="comment-del" data-id="' + esc(cm.id) + '" data-post="' + esc(p.id) + '">삭제</button></div>' : '') +
        '</div>';
      }).join('') + '</div>' : '<p class="cc-cmt-empty">아직 댓글이 없어요. 첫 댓글을 남겨 보세요.</p>') +
      '<div class="cc-cmt-form">' +
        '<textarea id="ccCommentInput" rows="2" maxlength="300" placeholder="댓글을 남겨 보세요 (서로 존중하는 말로)" aria-label="댓글 입력"></textarea>' +
        '<button type="button" class="cc-cmt-send" id="ccCommentSend" data-cc-act="comment-submit" data-id="' + esc(p.id) + '">등록</button>' +
      '</div>' +
      (nick ? '' : '<p class="cc-cmt-nickhint">닉네임은 첫 글쓰기에서 정해요 · 지금은 ‘손님’으로 표시돼요</p>') +
    '</section>';

    return head + top + cmtHtml + sheetHtml();
  }

  function backLink(href, label) {
    var ic = '';
    try { if (typeof window.icon === 'function') ic = window.icon('next'); } catch (e) {}
    return '<a class="back" href="' + href + '">' + ic + esc(label) + '</a>';
  }
  function heading(title) {
    try { if (typeof window.heading === 'function') return window.heading(title); } catch (e) {}
    return '<div class="page-title"><h1>' + esc(title) + '</h1></div>';
  }

  /* ---------- 시트(모달) ---------- */
  function sheetHtml() {
    if (!sheet) return '';
    var inner = '';
    if (sheet.type === 'write') inner = writeSheetHtml();
    else if (sheet.type === 'menu') inner = menuSheetHtml();
    else if (sheet.type === 'report') inner = reportSheetHtml();
    else if (sheet.type === 'blocks') inner = blocksSheetHtml();
    else if (sheet.type === 'confirmDelete') inner = confirmDeleteSheetHtml();
    else if (sheet.type === 'region') inner = regionSheetHtml();
    if (!inner) return '';
    return '<div class="cc-backdrop" id="ccBackdrop" data-cc-backdrop="1">' + inner + '</div>';
  }

  function sheetHead(title) {
    return '<div class="cc-sheet-head"><h2 id="ccSheetTitle">' + title + '</h2><button type="button" class="cc-x" data-cc-act="close" aria-label="닫기">✕</button></div>';
  }

  function photoPreviewHtml() {
    var ph = (sheet && sheet.draft) ? sheet.draft.photo : '';
    if (!ph) return '';
    return '<div class="cc-photo-prev" id="ccPhotoPrev"><img src="' + esc(ph) + '" alt="첨부한 사진 미리보기">' +
      '<button type="button" class="cc-photo-rm" id="ccPhotoRemove" data-cc-act="photo-remove">✕ 사진 빼기</button></div>';
  }

  function pollOptRowHtml(i, text, canDel) {
    return '<div class="cc-poll-opt-row"><input type="text" class="cc-poll-opt" maxlength="40" placeholder="선택지 ' + (i + 1) + '" aria-label="선택지 ' + (i + 1) + '" value="' + esc(text || '') + '">' +
      '<button type="button" class="cc-poll-opt-del" data-cc-act="poll-opt-del" aria-label="선택지 삭제"' + (canDel ? '' : ' hidden') + '>✕</button></div>';
  }
  function pollFormHtml(d) {
    var p = (d && d.poll) || {};
    var on = !!(d && d.pollOn);
    var texts = (Array.isArray(p.options) && p.options.length)
      ? p.options.map(function (o) { return typeof o === 'string' ? o : (o.text || ''); })
      : ['', ''];
    while (texts.length < 2) texts.push('');
    texts = texts.slice(0, 5);
    var rows = texts.map(function (t, i) { return pollOptRowHtml(i, t, texts.length > 2); }).join('');
    var days = Number(p.days || 0);
    var dayOpts = [['0', '제한 없음'], ['1', '1일'], ['3', '3일'], ['7', '7일']].map(function (x) {
      return '<option value="' + x[0] + '"' + (String(days) === x[0] ? ' selected' : '') + '>' + x[1] + '</option>';
    }).join('');
    var multi = !!p.multi;
    return '<div class="cc-poll-toggle-row"><button type="button" class="cc-poll-toggle" id="ccPollToggle" data-cc-act="poll-toggle" aria-pressed="' + on + '"><span aria-hidden="true">📊</span> 투표 추가하기</button></div>' +
      '<div class="cc-poll-box" id="ccPollBox"' + (on ? '' : ' hidden') + '>' +
        '<div class="cc-f"><label for="ccPollQuestion">투표 질문 <small>(선택 — 비워 두면 제목·본문으로 표시)</small></label><input type="text" id="ccPollQuestion" maxlength="60" placeholder="예: 이번 주말 점심 메뉴는?" value="' + esc(p.question || '') + '"></div>' +
        '<div class="cc-f"><label>선택지 <small>(2~5개)</small></label><div id="ccPollOpts">' + rows + '</div>' +
          '<button type="button" class="cc-poll-opt-add" id="ccPollAddOpt" data-cc-act="poll-opt-add"' + (texts.length >= 5 ? ' disabled' : '') + '>＋ 선택지 추가</button></div>' +
        '<div class="cc-f"><label for="ccPollDays">마감 기간</label><select id="ccPollDays">' + dayOpts + '</select></div>' +
        '<div class="cc-f"><label>중복 선택</label><button type="button" class="cc-switch" id="ccPollMulti" data-cc-act="poll-multi-toggle" aria-pressed="' + multi + '" aria-label="중복 선택 설정"><span class="cc-switch-knob" aria-hidden="true"></span><span class="cc-switch-txt">' + (multi ? '복수 선택 가능' : '단일 선택 (1인 1표)') + '</span></button></div>' +
        '<p class="cc-poll-note">선택지 2개 이상 입력하면 투표가 만들어져요. 한 사람(브라우저)당 한 표로 집계돼요.</p>' +
      '</div>';
  }
  function refreshPollOptUi() {
    var box = document.getElementById('ccPollOpts'); if (!box) return;
    var rows = box.querySelectorAll('.cc-poll-opt-row');
    for (var i = 0; i < rows.length; i++) {
      var inp = rows[i].querySelector('.cc-poll-opt'); if (inp) { inp.placeholder = '선택지 ' + (i + 1); inp.setAttribute('aria-label', '선택지 ' + (i + 1)); }
      var del = rows[i].querySelector('.cc-poll-opt-del'); if (del) del.hidden = rows.length <= 2;
    }
    var addBtn = document.getElementById('ccPollAddOpt'); if (addBtn) addBtn.disabled = rows.length >= 5;
  }

  function writeSheetHtml() {
    var d = (sheet && sheet.draft) || {};
    var isEdit = !!(sheet && sheet.editId);
    var cats = '<option value="">말머리 선택</option>' + CATS.map(function (c) {
      return '<option value="' + c.key + '"' + (d.cat === c.key ? ' selected' : '') + '>' + c.emoji + ' ' + c.label + '</option>';
    }).join('');
    var shops = shopList();
    var opts = '<option value="">매장 태그 안 함 (선택)</option>' + shops.map(function (s) {
      return '<option value="' + esc(s.id) + '"' + (String(d.shopId || '') === s.id ? ' selected' : '') + '>' + esc(s.name + (s.region ? ' · ' + s.region : '')) + '</option>';
    }).join('');
    return '<div class="cc-sheet" id="ccWriteSheet" role="dialog" aria-modal="true" aria-labelledby="ccSheetTitle">' +
      sheetHead(isEdit ? '✏️ 글 수정' : '📝 우리 동네 글쓰기') +
      '<p class="cc-note">동네 이웃과 나눌 소식을 가볍게 적어 주세요. 광고·욕설·허위정보는 운영원칙에 따라 숨김·삭제될 수 있어요.</p>' +
      '<div class="cc-f"><label for="ccCat">말머리 <b class="cc-req">*</b></label><select id="ccCat" aria-label="말머리 선택">' + cats + '</select></div>' +
      '<div class="cc-f"><label for="ccTitle">제목 <small>(선택)</small></label><input type="text" id="ccTitle" maxlength="50" placeholder="예: 고잔동 새로 생긴 국밥집 다녀왔어요" value="' + esc(d.title || '') + '"></div>' +
      '<div class="cc-f"><label for="ccRegion">지역 <small>(기본값은 지금 고른 동네 · 바꿀 수 있어요)</small></label><input type="text" id="ccRegion" maxlength="40" placeholder="예: 경기도 안산시 단원구" value="' + esc(d.region || '') + '"></div>' +
      '<div class="cc-f"><label for="ccBody">본문 <b class="cc-req">*</b></label><textarea id="ccBody" rows="5" maxlength="1000" placeholder="이웃에게 알려 주고 싶은 내용을 적어 주세요">' + esc(d.body || '') + '</textarea></div>' +
      pollFormHtml(d) +
      '<div class="cc-f"><label for="ccPhotoInput">사진 1장 <small>(선택 · 자동으로 960px 이하로 줄여 저장)</small></label>' +
        '<div class="cc-photo-row"><label class="cc-photo-add" for="ccPhotoInput">📷 사진 첨부</label><input type="file" id="ccPhotoInput" accept="image/*" class="cc-file-hidden"></div>' +
        '<div id="ccPhotoBox">' + photoPreviewHtml() + '</div>' +
      '</div>' +
      (shops.length ? '<div class="cc-f"><label for="ccShop">매장 태그 <small>(선택 · 우리동네 모아에 등록된 매장 연결)</small></label><select id="ccShop" aria-label="매장 태그">' + opts + '</select></div>' : '') +
      '<div class="cc-f"><label for="ccNick">닉네임 <small>(비우면 ‘손님’으로 표시)</small></label><input type="text" id="ccNick" maxlength="16" placeholder="예: 고잔동 이웃" value="' + esc(d.nick || '') + '"></div>' +
      '<div class="cc-agree-row"><input type="checkbox" id="ccAgree"><label for="ccAgree">커뮤니티 운영원칙 및 이용약관에 동의합니다 <b class="cc-req">(필수)</b></label></div>' +
      '<p class="cc-agree-note">서로 존중하는 말로 소통해요 · 광고·욕설·허위정보 금지 · <a href="../terms.html" target="_blank" rel="noopener">이용약관 보기</a></p>' +
      '<div class="cc-btns"><button type="button" class="secondary" data-cc-act="close">취소</button>' +
        '<button type="button" class="primary" id="ccSubmitBtn" data-cc-act="submit">' + (isEdit ? '수정 완료' : '등록하기') + '</button></div>' +
    '</div>';
  }

  function findCommentByMenu(m) {
    var st = readState();
    for (var i = 0; i < st.posts.length; i++) {
      var p = st.posts[i];
      if (String(p.id) !== String(m.postId)) continue;
      var cs = Array.isArray(p.comments) ? p.comments : [];
      for (var k = 0; k < cs.length; k++) if (String(cs[k].id) === String(m.id)) return { post: p, comment: cs[k] };
    }
    return null;
  }

  function menuSheetHtml() {
    var m = sheet.menu || {};
    var st = readState(), meUid = st.uid;
    var target, isMine, authorId, authorName, typeLabel;
    if (m.type === 'comment') {
      var hit = findCommentByMenu(m);
      if (!hit) return '';
      target = hit.comment; authorId = target.authorId; authorName = target.authorName || '손님'; typeLabel = '댓글';
    } else {
      var p = Store.post(m.id);
      if (!p) return '';
      target = p; authorId = p.authorId; authorName = p.authorName || '손님'; typeLabel = '글';
    }
    isMine = String(authorId) === String(meUid);
    var items = '';
    if (isMine) {
      if (m.type === 'post') items += '<button type="button" class="cc-menu-item" data-cc-act="edit" data-id="' + esc(m.id) + '"><span aria-hidden="true">✏️</span> 수정하기</button>';
      items += '<button type="button" class="cc-menu-item danger" data-cc-act="delete-ask" data-type="' + esc(m.type) + '" data-id="' + esc(m.id) + '" data-post="' + esc(m.postId || m.id) + '"><span aria-hidden="true">🗑️</span> ' + (m.type === 'comment' ? '이 댓글 삭제하기' : '이 글 삭제하기') + '</button>';
    } else {
      items += '<button type="button" class="cc-menu-item" data-cc-act="report-open" data-type="' + esc(m.type) + '" data-id="' + esc(m.id) + '" data-post="' + esc(m.postId || m.id) + '"><span aria-hidden="true">🚨</span> ' + typeLabel + ' 신고하기</button>';
      items += '<button type="button" class="cc-menu-item danger" data-cc-act="block" data-uid="' + esc(authorId) + '" data-name="' + esc(authorName) + '" data-post="' + esc(m.postId || m.id) + '" data-type="' + esc(m.type) + '"><span aria-hidden="true">🚫</span> ' + esc(authorName) + ' 님 차단하기</button>';
    }
    return '<div class="cc-sheet" id="ccMenuSheet" role="dialog" aria-modal="true" aria-labelledby="ccSheetTitle">' +
      sheetHead('⋯ ' + typeLabel + ' 메뉴') +
      '<p class="cc-menu-who"><b>' + esc(authorName) + '</b> ' + roleBadge(target.authorRole) + ' 님의 ' + typeLabel + '</p>' +
      items +
      '<button type="button" class="cc-menu-item cc-menu-cancel" data-cc-act="close">취소</button>' +
    '</div>';
  }

  function reportTargetOf(r) {
    var out = { typeLabel: r.type === 'comment' ? '댓글' : '글', authorName: r.authorName || '', body: r.body || '', authorId: r.authorId || '' };
    return out;
  }

  function reportSheetHtml() {
    var r = sheet.report || {};
    var info = reportTargetOf(r);
    var reasons = REPORT_REASONS.map(function (x, i) {
      return '<label class="cc-reason"><input type="radio" name="ccReportReason" value="' + esc(x) + '"' + (i === 0 ? '' : '') + '><span>' + esc(x) + '</span></label>';
    }).join('');
    return '<div class="cc-sheet" id="ccReportSheet" role="dialog" aria-modal="true" aria-labelledby="ccSheetTitle">' +
      sheetHead('🚨 ' + esc(info.typeLabel) + ' 신고하기') +
      '<div class="cc-report-target"><b>' + esc(info.authorName || '손님') + '</b> 님의 ' + esc(info.typeLabel) +
        '<div class="cc-report-snip">' + esc(clip(info.body, 90)) + '</div></div>' +
      '<div class="cc-reasons" role="radiogroup" aria-label="신고 사유">' + reasons + '</div>' +
      '<div class="cc-f"><label for="ccReportMemo">추가 설명 <small>(선택)</small></label><textarea id="ccReportMemo" rows="2" maxlength="200" placeholder="어떤 점이 문제인지 간단히 적어 주세요"></textarea></div>' +
      '<div class="cc-btns"><button type="button" class="secondary" data-cc-act="close">취소</button>' +
        '<button type="button" class="primary cc-danger" id="ccReportSubmit" data-cc-act="report-submit">신고 접수</button></div>' +
      '<p class="cc-note">신고한 ' + esc(info.typeLabel) + '은 내 화면에서 바로 숨겨지고, 본사 관리자가 확인 후 숨김·복구·삭제 조치를 해요.</p>' +
    '</div>';
  }

  function regionSheetHtml() {
    var regs = Array.isArray(window.MOA_KR_REGIONS) ? window.MOA_KR_REGIONS : [];
    var sido = sheet.sido || '';
    var area = currentArea();
    var body = '', title = '📍 동네 선택';
    if (!sido) {
      body = '<div class="cc-region-grid">' +
        '<button type="button" class="cc-region-item' + (!area ? ' on' : '') + '" data-cc-act="region-all">전체 동네</button>' +
        regs.map(function (r) {
          return '<button type="button" class="cc-region-item' + (area.indexOf(r.name) === 0 ? ' on' : '') + '" data-cc-act="region-sido" data-sido="' + esc(r.name) + '">' + esc(r.name) + '</button>';
        }).join('') +
      '</div>';
    } else {
      var reg = regs.filter(function (r) { return r.name === sido; })[0] || { name: sido, cities: [] };
      title = '📍 ' + esc(sido);
      body = '<button type="button" class="cc-region-back" data-cc-act="region-back">← 시·도 다시 선택</button>' +
        '<div class="cc-region-grid">' +
        '<button type="button" class="cc-region-item' + (area === sido ? ' on' : '') + '" data-cc-act="region-pick" data-sido="' + esc(sido) + '" data-city="">' + esc(sido) + ' 전체</button>' +
        reg.cities.map(function (c) {
          var lab = sido + ' ' + c;
          return '<button type="button" class="cc-region-item' + (area === lab ? ' on' : '') + '" data-cc-act="region-pick" data-sido="' + esc(sido) + '" data-city="' + esc(c) + '">' + esc(c) + '</button>';
        }).join('') +
        '</div>';
    }
    return '<div class="cc-sheet cc-region-sheet" id="ccRegionSheet" role="dialog" aria-modal="true" aria-labelledby="ccSheetTitle">' +
      sheetHead(title) +
      '<p class="cc-note">동네를 고르면 그 동네 이웃의 글을 먼저 보여줘요. 언제든 바꿀 수 있어요.</p>' +
      body +
      '<div class="cc-btns"><button type="button" class="primary" data-cc-act="close">닫기</button></div>' +
    '</div>';
  }

  function blocksSheetHtml() {
    var bl = readBlocks();
    var rows = bl.length ? bl.map(function (b) {
      var d = Date.parse(b.at || '');
      var when = d ? timeLabel(b.at) : '';
      return '<div class="cc-block-row" data-block-uid="' + esc(b.uid) + '"><span class="cc-block-name"><b>' + esc(b.name || '이웃') + '</b>' + (when ? '<small> · ' + esc(when) + ' 차단</small>' : '') + '</span>' +
        '<button type="button" class="cc-unblock" data-cc-act="unblock" data-uid="' + esc(b.uid) + '">차단 해제</button></div>';
    }).join('') : '<p class="cc-empty-line" id="ccBlocksEmpty">아직 차단한 사용자가 없어요.<br>글·댓글의 ⋯ 메뉴에서 ‘차단하기’를 누르면 여기에 모여요.</p>';
    return '<div class="cc-sheet" id="ccBlocksSheet" role="dialog" aria-modal="true" aria-labelledby="ccSheetTitle">' +
      sheetHead('🚫 차단 관리') +
      '<p class="cc-note">차단한 사용자의 글과 댓글은 내 화면에서 보이지 않아요. 언제든 해제할 수 있어요.</p>' +
      '<div class="cc-block-list">' + rows + '</div>' +
      '<div class="cc-btns"><button type="button" class="primary" data-cc-act="close">닫기</button></div>' +
    '</div>';
  }

  function confirmDeleteSheetHtml() {
    var isComment = sheet.kind === 'comment';
    return '<div class="cc-sheet" id="ccConfirmSheet" role="dialog" aria-modal="true" aria-labelledby="ccSheetTitle">' +
      sheetHead(isComment ? '🗑️ 댓글을 삭제할까요?' : '🗑️ 글을 삭제할까요?') +
      '<p class="cc-note">' + (isComment ? '삭제한 댓글은 되돌릴 수 없어요.' : '삭제한 글과 댓글은 되돌릴 수 없어요.') + '</p>' +
      '<div class="cc-btns"><button type="button" class="secondary" data-cc-act="close">취소</button>' +
        '<button type="button" class="primary cc-danger" id="ccDeleteNow" data-cc-act="delete-now">삭제하기</button></div>' +
    '</div>';
  }

  /* ---------- 동작 ---------- */
  function openWrite(id) {
    var st = readState();
    if (id) {
      var p = Store.post(id);
      if (!p) { hostToast('글을 찾을 수 없어요.'); return; }
      if (String(p.authorId) !== String(st.uid)) { hostToast('내가 쓴 글만 수정할 수 있어요.'); return; }
      var pp = p.poll ? JSON.parse(JSON.stringify(p.poll)) : null;
      sheet = { type: 'write', editId: String(id), draft: { cat: p.cat || '', title: p.title || '', region: p.region || '', body: p.body || '', photo: p.photo || '', shopId: p.shopId || '', nick: p.authorName || st.nick || '', pollOn: !!pp, poll: pp } };
      rerender('#ccTitle');
    } else {
      var params = new URLSearchParams((location.hash.split('?')[1] || ''));
      var preCat = String(params.get('cat') || '');
      if (preCat === 'all' || !CATS.some(function (c) { return c.key === preCat; })) preCat = '';
      var area = currentArea();
      if (!area) { try { if (typeof window.checkoutDefaultArea === 'function') area = String(window.checkoutDefaultArea() || ''); } catch (e) {} }
      sheet = { type: 'write', editId: '', draft: { cat: preCat, title: '', region: area || '', body: '', photo: '', shopId: '', nick: st.nick || memberName() || '', pollOn: false, poll: null } };
      rerender('#ccCat');
    }
  }

  function val(id) { var el = document.getElementById(id); return el ? String(el.value || '').trim() : ''; }

  function submitWrite() {
    if (!sheet || sheet.type !== 'write') return;
    var isEdit = !!sheet.editId;
    var cat = val('ccCat');
    var title = val('ccTitle').slice(0, 50);
    var region = val('ccRegion').slice(0, 40);
    var body = val('ccBody');
    var nick = val('ccNick').slice(0, 16);
    var shopSel = document.getElementById('ccShop');
    var shopId = shopSel ? val('ccShop') : ((sheet && sheet.draft && sheet.draft.shopId) || '');
    var agree = document.getElementById('ccAgree');

    if (!cat) { hostToast('말머리를 선택해 주세요.'); var elc = document.getElementById('ccCat'); if (elc) { try { elc.focus(); } catch (e) {} } return; }
    if (body.length < 2) { hostToast('본문을 2자 이상 입력해 주세요.'); var elb = document.getElementById('ccBody'); if (elb) { try { elb.focus(); } catch (e) {} } return; }
    if (!agree || !agree.checked) { hostToast('커뮤니티 운영원칙에 동의해야 등록할 수 있어요.'); if (agree) { try { agree.focus(); } catch (e) {} } return; }

    /* 📊 투표(선택) — 켜져 있으면 질문·선택지 2~5개·마감 기간·중복 선택을 읽는다 */
    var pollToggle = document.getElementById('ccPollToggle');
    var pollOn = !!(pollToggle && pollToggle.getAttribute('aria-pressed') === 'true');
    var newPoll = null;
    if (pollOn) {
      var pOptEls = document.querySelectorAll('#ccPollOpts .cc-poll-opt');
      var pTexts = [];
      for (var pi = 0; pi < pOptEls.length; pi++) { var pt = String(pOptEls[pi].value || '').trim(); if (pt) pTexts.push(pt.slice(0, 40)); }
      pTexts = pTexts.slice(0, 5);
      if (pTexts.length < 2) { hostToast('투표 선택지를 2개 이상 입력해 주세요.'); return; }
      var pDays = Number(val('ccPollDays') || 0); if ([0, 1, 3, 7].indexOf(pDays) < 0) pDays = 0;
      var pMultiBtn = document.getElementById('ccPollMulti');
      var pMulti = !!(pMultiBtn && pMultiBtn.getAttribute('aria-pressed') === 'true');
      newPoll = {
        question: val('ccPollQuestion').slice(0, 60),
        options: pTexts.map(function (t, i) { return { id: 'o' + (i + 1), text: t }; }),
        multi: pMulti, days: pDays,
        closesAt: (pDays > 0 ? new Date(Date.now() + pDays * 86400000).toISOString() : null),
        createdAt: nowIso(), votes: {}
      };
    }

    var photo = sheet.draft ? (sheet.draft.photo || '') : '';
    var shopName = '';
    if (shopId) {
      var arr = getShops();
      for (var i = 0; i < arr.length; i++) if (String(arr[i][0]) === String(shopId)) { shopName = String(arr[i][1] || ''); break; }
    }
    var st = readState();
    var nickFinal = nick || '손님';

    if (isEdit) {
      var p = null;
      for (var k = 0; k < st.posts.length; k++) if (String(st.posts[k].id) === String(sheet.editId)) { p = st.posts[k]; break; }
      if (!p) { sheet = null; rerender(); hostToast('글을 찾을 수 없어요.'); return; }
      /* 투표 수정: 선택지 문구·개수가 그대로면 기존 득표 유지, 바뀌면 득표 초기화 */
      var prevPoll = p.poll || null;
      if (newPoll && prevPoll) {
        var sameOpts = Array.isArray(prevPoll.options) && prevPoll.options.length === newPoll.options.length &&
          prevPoll.options.every(function (o, oi) { return String(o.text) === String(newPoll.options[oi].text); });
        if (sameOpts) {
          newPoll.votes = prevPoll.votes || {};
          newPoll.createdAt = prevPoll.createdAt || newPoll.createdAt;
          if (Number(prevPoll.days || 0) === newPoll.days && prevPoll.closesAt) newPoll.closesAt = prevPoll.closesAt;
        }
      }
      p.poll = newPoll;
      p.cat = cat; p.title = title; p.region = region; p.body = body; p.photo = photo; p.shopId = shopId; p.shopName = shopName;
      p.authorName = nickFinal; p.updatedAt = nowIso(); st.nick = nickFinal;
      if (!writeState(st)) { hostToast('저장 공간이 부족해 수정하지 못했어요. 사진을 빼고 다시 시도해 주세요.'); return; }
      sheet = null; rerender(); hostToast('✏️ 글을 수정했어요.');
      return;
    }

    var post = {
      id: genId('c'), cat: cat, title: title, body: body, region: region, photo: photo, shopId: shopId, shopName: shopName,
      authorId: st.uid, authorName: nickFinal, authorRole: myRole(),
      createdAt: nowIso(), updatedAt: null, likes: [], comments: [], status: 'visible', pinned: false, poll: newPoll
    };
    st.posts.unshift(post);
    st.nick = nickFinal;
    if (!writeState(st)) {
      st.posts.shift();
      hostToast('저장 공간이 부족해 글을 등록하지 못했어요. 사진을 빼고 다시 시도해 주세요.');
      return;
    }
    sheet = null;
    rerender();
    hostToast('📝 글을 등록했어요 · 동네 이웃에게 보여요');
  }

  function submitReport() {
    if (!sheet || sheet.type !== 'report') return;
    var r = sheet.report || {};
    var picked = document.querySelector('input[name="ccReportReason"]:checked');
    if (!picked) { hostToast('신고 사유를 선택해 주세요.'); return; }
    var memo = val('ccReportMemo').slice(0, 200);
    var st = readState();
    var post = Store.post(r.postId);
    var snapshotTitle = '', snapshotBody = '', targetId = r.id;
    if (r.type === 'comment') {
      var cs = (post && Array.isArray(post.comments)) ? post.comments : [];
      for (var i = 0; i < cs.length; i++) if (String(cs[i].id) === String(r.id)) { snapshotBody = cs[i].body || ''; break; }
      snapshotTitle = (post && post.title) ? post.title : '';
    } else if (post) {
      snapshotTitle = post.title || ''; snapshotBody = post.body || '';
    }
    var rep = {
      id: genId('r'), targetType: r.type === 'comment' ? 'comment' : 'post', targetId: String(targetId), postId: String(r.postId || r.id),
      commentId: r.type === 'comment' ? String(r.id) : '',
      reason: picked.value, memo: memo,
      reporterId: st.uid, reporterName: st.nick || memberName() || '손님',
      reportedAuthorId: r.authorId || '', reportedName: r.authorName || '손님',
      snapshotTitle: String(snapshotTitle || '').slice(0, 80), snapshotBody: String(snapshotBody || '').slice(0, 300),
      createdAt: nowIso(), status: 'open', handledAt: null
    };
    if (!Store.addReport(rep)) { hostToast('신고를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.'); return; }
    var wasPost = r.type !== 'comment';
    sheet = null;
    if (wasPost) {
      if (location.hash.indexOf('#community/') === 0) location.hash = '#community';
      else rerender();
    } else rerender();
    hostToast('🚨 신고를 접수했어요 · 내 화면에서 숨겼어요');
  }

  function submitComment(postId) {
    var el = document.getElementById('ccCommentInput');
    var body = el ? String(el.value || '').trim() : '';
    if (!body) { hostToast('댓글 내용을 입력해 주세요.'); if (el) { try { el.focus(); } catch (e) {} } return; }
    var st = readState();
    var nick = st.nick || memberName() || '손님';
    var c = { id: genId('m'), authorId: st.uid, authorName: nick, authorRole: myRole(), body: body.slice(0, 300), createdAt: nowIso(), hidden: false };
    if (!st.nick) { st.nick = nick; writeState(st); }
    if (!Store.addComment(postId, c)) { hostToast('댓글을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.'); return; }
    rerender();
    hostToast('💬 댓글을 등록했어요');
  }

  function compressImage(file, cb) {
    try {
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          try {
            var max = 960;
            var w = img.width || 960, h = img.height || 960;
            if (w > max || h > max) { var s = Math.min(max / w, max / h); w = Math.max(1, Math.round(w * s)); h = Math.max(1, Math.round(h * s)); }
            var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
            var ctx = cv.getContext('2d');
            ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            cb(cv.toDataURL('image/jpeg', 0.75));
          } catch (e) { hostToast('사진을 줄이지 못했어요. 다른 사진으로 시도해 주세요.'); }
        };
        img.onerror = function () { hostToast('사진을 읽지 못했어요. 다른 사진으로 시도해 주세요.'); };
        img.src = reader.result;
      };
      reader.onerror = function () { hostToast('사진을 읽지 못했어요.'); };
      reader.readAsDataURL(file);
    } catch (e) { hostToast('사진을 첨부하지 못했어요.'); }
  }

  function handlePhotoInput(input) {
    var f = input && input.files && input.files[0];
    if (!f) return;
    if (!/^image\//i.test(f.type || '')) { hostToast('사진 파일만 첨부할 수 있어요.'); try { input.value = ''; } catch (e) {} return; }
    compressImage(f, function (url) {
      if (!sheet || sheet.type !== 'write' || !sheet.draft) return;
      sheet.draft.photo = url;
      var box = document.getElementById('ccPhotoBox');
      if (box) box.innerHTML = photoPreviewHtml();
      hostToast('📷 사진을 첨부했어요');
    });
  }

  /* ---------- 이벤트 위임 ---------- */
  function onClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var el = t.closest('[data-cc-act]');
    if (!el) {
      var bd = t.closest('[data-cc-backdrop]');
      if (bd && t === bd) { e.preventDefault(); sheet = null; rerender(); }
      return;
    }
    var act = el.getAttribute('data-cc-act');
    var id = el.getAttribute('data-id') || '';
    if (act === 'new') { e.preventDefault(); openWrite(null); return; }
    if (act === 'close') { e.preventDefault(); sheet = null; rerender(); return; }
    if (act === 'open') { e.preventDefault(); if (id) location.hash = '#community/' + id; return; }
    if (act === 'like') {
      e.preventDefault(); e.stopPropagation();
      if (id) { var n = Store.toggleLike(id); rerender(); if (n != null) hostToast('👍 공감 ' + n + '개'); }
      return;
    }
    if (act === 'menu') {
      e.preventDefault(); e.stopPropagation();
      var type = el.getAttribute('data-type') || 'post';
      var postId = el.getAttribute('data-post') || id;
      sheet = { type: 'menu', menu: { type: type, id: id, postId: postId } };
      rerender();
      return;
    }
    if (act === 'edit') { e.preventDefault(); sheet = null; openWrite(id); return; }
    if (act === 'delete-ask') {
      e.preventDefault();
      var dt = el.getAttribute('data-type') || 'post';
      sheet = { type: 'confirmDelete', kind: dt === 'comment' ? 'comment' : 'post', id: id, postId: el.getAttribute('data-post') || id };
      rerender();
      return;
    }
    if (act === 'delete-now') {
      e.preventDefault();
      var s = sheet || {};
      if (s.kind === 'comment') {
        Store.removeComment(s.postId, s.id);
        sheet = null; rerender(); hostToast('🗑️ 댓글을 삭제했어요');
      } else {
        Store.removePost(s.id || s.postId);
        sheet = null;
        var inDetail = location.hash.indexOf('#community/') === 0;
        if (inDetail) location.hash = '#community'; else rerender();
        hostToast('🗑️ 글을 삭제했어요');
      }
      return;
    }
    if (act === 'report-open') {
      e.preventDefault();
      var rt = el.getAttribute('data-type') || 'post';
      var rpid = el.getAttribute('data-post') || id;
      var post = Store.post(rpid);
      var authorId = '', authorName = '손님', body = '';
      if (rt === 'comment') {
        var cs = (post && Array.isArray(post.comments)) ? post.comments : [];
        for (var i = 0; i < cs.length; i++) if (String(cs[i].id) === String(id)) { authorId = cs[i].authorId; authorName = cs[i].authorName || '손님'; body = cs[i].body || ''; break; }
      } else if (post) { authorId = post.authorId; authorName = post.authorName || '손님'; body = (post.title ? post.title + ' — ' : '') + (post.body || ''); }
      sheet = { type: 'report', report: { type: rt === 'comment' ? 'comment' : 'post', id: id, postId: rpid, authorId: authorId, authorName: authorName, body: body } };
      rerender();
      return;
    }
    if (act === 'report-submit') { e.preventDefault(); submitReport(); return; }
    if (act === 'block') {
      e.preventDefault();
      var auid = el.getAttribute('data-uid') || '', aname = el.getAttribute('data-name') || '이웃';
      if (!auid) return;
      Store.blockAuthor(auid, aname);
      var fromType = el.getAttribute('data-type') || 'post';
      sheet = null;
      if (fromType === 'post' && location.hash.indexOf('#community/') === 0) location.hash = '#community';
      else rerender();
      hostToast('🚫 ' + aname + ' 님을 차단했어요 · 글·댓글이 내 화면에서 숨겨져요');
      return;
    }
    if (act === 'region-open') { e.preventDefault(); sheet = { type: 'region', sido: '' }; rerender(); return; }
    if (act === 'region-sido') { e.preventDefault(); sheet = { type: 'region', sido: el.getAttribute('data-sido') || '' }; rerender(); return; }
    if (act === 'region-back') { e.preventDefault(); sheet = { type: 'region', sido: '' }; rerender(); return; }
    if (act === 'region-pick' || act === 'region-all') {
      e.preventDefault();
      var rsido = el.getAttribute('data-sido') || '', rcity = el.getAttribute('data-city') || '';
      var isAll = (act === 'region-all') || !rsido;
      try { if (isAll) ls.removeItem(AREA_KEY); else ls.setItem(AREA_KEY, rsido + (rcity ? ' ' + rcity : '')); } catch (err) {}
      var rlabel = isAll ? '전체 동네' : (rsido + (rcity ? ' ' + rcity : ''));
      sheet = null;
      var rqs = (location.hash.split('?')[1] || '');
      var rcat = new URLSearchParams(rqs).get('cat') || 'all';
      var rnext = buildHref(rcat, false);
      if (location.hash !== rnext) location.hash = rnext; else rerender();
      hostToast('📍 ' + rlabel + '로 설정했어요');
      return;
    }
    if (act === 'vote') {
      e.preventDefault(); e.stopPropagation();
      var vp = el.getAttribute('data-post') || '', vo = el.getAttribute('data-opt') || '';
      if (vp && vo) {
        var vr = Store.vote(vp, vo, readState().uid);
        if (vr && vr.ok) {
          rerender();
          hostToast(vr.cancelled ? '↩ 투표를 취소했어요' : ('🗳️ 투표했어요 · ' + vr.tally.voters + '명 참여'));
        } else if (vr && vr.reason === 'closed') hostToast('⏱ 마감된 투표예요 · 결과만 볼 수 있어요');
        else hostToast('투표를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.');
      }
      return;
    }
    if (act === 'vote-cancel') {
      e.preventDefault(); e.stopPropagation();
      var cp = el.getAttribute('data-post') || '';
      if (cp) { Store.cancelVote(cp); rerender(); hostToast('↩ 투표를 취소했어요 · 다시 선택할 수 있어요'); }
      return;
    }
    if (act === 'poll-toggle') {
      e.preventDefault();
      var pbox = document.getElementById('ccPollBox');
      var pon = el.getAttribute('aria-pressed') === 'true';
      el.setAttribute('aria-pressed', pon ? 'false' : 'true');
      if (pbox) pbox.hidden = pon;
      if (sheet && sheet.draft) sheet.draft.pollOn = !pon;
      return;
    }
    if (act === 'poll-multi-toggle') {
      e.preventDefault();
      var pmon = el.getAttribute('aria-pressed') === 'true';
      el.setAttribute('aria-pressed', pmon ? 'false' : 'true');
      var ptxt = el.querySelector('.cc-switch-txt');
      if (ptxt) ptxt.textContent = pmon ? '단일 선택 (1인 1표)' : '복수 선택 가능';
      if (sheet && sheet.draft) { sheet.draft.poll = sheet.draft.poll || {}; sheet.draft.poll.multi = !pmon; }
      return;
    }
    if (act === 'poll-opt-add') {
      e.preventDefault();
      var pboxEl = document.getElementById('ccPollOpts');
      if (!pboxEl) return;
      var rowsNow = pboxEl.querySelectorAll('.cc-poll-opt-row').length;
      if (rowsNow >= 5) { hostToast('선택지는 최대 5개까지 만들 수 있어요.'); return; }
      var wrap = document.createElement('div');
      wrap.innerHTML = pollOptRowHtml(rowsNow, '', true);
      var newRow = wrap.firstChild;
      pboxEl.appendChild(newRow);
      refreshPollOptUi();
      try { var pinp = newRow.querySelector('input'); if (pinp) pinp.focus(); } catch (e2) {}
      return;
    }
    if (act === 'poll-opt-del') {
      e.preventDefault();
      var prow = el.closest('.cc-poll-opt-row');
      var pboxDel = document.getElementById('ccPollOpts');
      if (!prow || !pboxDel) return;
      if (pboxDel.querySelectorAll('.cc-poll-opt-row').length <= 2) { hostToast('선택지는 최소 2개가 필요해요.'); return; }
      prow.parentNode.removeChild(prow);
      refreshPollOptUi();
      return;
    }
    if (act === 'blocks-open') { e.preventDefault(); sheet = { type: 'blocks' }; rerender(); return; }
    if (act === 'unblock') {
      e.preventDefault();
      var uuid = el.getAttribute('data-uid') || '';
      if (uuid) { Store.unblock(uuid); rerender(); hostToast('차단을 해제했어요 · 이제 글·댓글이 다시 보여요'); }
      return;
    }
    if (act === 'submit') { e.preventDefault(); submitWrite(); return; }
    if (act === 'comment-submit') { e.preventDefault(); submitComment(id); return; }
    if (act === 'comment-del') {
      e.preventDefault();
      var cpid = el.getAttribute('data-post') || '', cid = id;
      if (cpid && cid) { Store.removeComment(cpid, cid); rerender(); hostToast('🗑️ 댓글을 삭제했어요'); }
      return;
    }
    if (act === 'photo-remove') {
      e.preventDefault();
      if (sheet && sheet.draft) sheet.draft.photo = '';
      var box = document.getElementById('ccPhotoBox');
      if (box) box.innerHTML = '';
      var inp = document.getElementById('ccPhotoInput');
      if (inp) { try { inp.value = ''; } catch (e) {} }
      return;
    }
  }

  function onChange(e) {
    var t = e.target;
    if (t && t.id === 'ccPhotoInput') handlePhotoInput(t);
  }

  if (CFG.ui) {
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    window.addEventListener('hashchange', function () { if (sheet) sheet = null; });
  }

  /* ---------- 홈 진입 CTA ---------- */
  function homeCta() {
    var n = 0;
    try {
      var st = peekState();
      if (st && Array.isArray(st.posts)) {
        var blocks = readBlocks(), myRep = myOpenReportTargets(st.uid);
        n = st.posts.filter(function (p) { return p.status === 'visible' && !isBlockedUid(p.authorId, blocks) && !myRep[String(p.id)]; }).length;
      }
    } catch (e) {}
    return '<a class="cc-home-cta" href="#community" id="ccHomeCta">' +
      '<span class="cc-home-ico" aria-hidden="true">💬</span>' +
      '<span class="cc-home-copy"><b>동네생활</b><small>이웃과 맛집 · 할인소식 · 동네질문 · 방문후기 나누기' + (n ? ' · 글 ' + n + '개' : '') + '</small></span>' +
      '<span class="cc-home-go" aria-hidden="true">›</span></a>';
  }

  window.MoaCommunityStore = Store;
  window.MoaCommunity = {
    version: '5.7',
    keys: KEYS,
    view: function (params, id) { return id ? detailView(String(id), params) : feedView(params || new URLSearchParams('')); },
    homeCta: homeCta,
    sheet: function () { return sheet; }
  };
})();
