/* AI 비서실 — 정적 프론트엔드 로직 (빌드 도구 없음)
 * - 입장 잠금: 초대 코드 → PIN 2단계, SHA-256 해시 비교 (Web Crypto, 실패 시 내장 구현)
 * - 실시간 동기화: Firebase Realtime Database REST API 폴링 (읽기 GET, 쓰기 PATCH/PUT)
 * - 가짜 작업/잡담 연출 없음: DB에 실제로 저장된 상태와 대화만 표시
 */
(function () {
  'use strict';

  var CONFIG = window.AI_OFFICE_CONFIG || {};

  var LS = {
    unlocked: 'aioffice.unlocked.v1',
    dbUrl: 'aioffice.firebaseDbUrl.v1',
    authOverride: 'aioffice.authOverride.v1'
  };

  var CHAT_TYPES = ['지시', '진행', '완료', '인계'];
  var TYPE_CLASS = { '지시': 'order', '진행': 'progress', '완료': 'done', '인계': 'handoff' };
  var FALLBACK_COLORS = ['#f97316', '#14b8a6', '#ec4899', '#8b5cf6', '#0ea5e9', '#eab308', '#ef4444', '#10b981'];
  var MAX_FAILS_BEFORE_WAIT = 5;
  var FAIL_WAIT_MS = 20000;

  var state = {
    unlocked: false,
    step: 1,
    failCount: 0,
    throttleUntil: 0,
    lockBusy: false,
    dbUrl: '',
    dbAgents: {},
    chat: [],
    chatFilter: 'all',
    lastSyncAt: 0,
    syncState: 'off', // off | connecting | online | error
    syncError: '',
    fetching: false,
    sending: false,
    pollTimer: null,
    authOverride: null,
    toastTimer: null
  };

  /* ---------------------------------------------------------------- DOM helpers */

  function $(sel, root) {
    return (root || document).querySelector(sel);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function pollInterval() {
    var n = Number(CONFIG.POLL_INTERVAL_MS);
    return isFinite(n) && n >= 2000 ? n : 7000;
  }

  function requestTimeout() {
    var n = Number(CONFIG.REQUEST_TIMEOUT_MS);
    return isFinite(n) && n >= 1000 ? n : 9000;
  }

  function officePath() {
    return String(CONFIG.OFFICE_PATH || 'office').replace(/^\/+|\/+$/g, '') || 'office';
  }

  function chatLimit() {
    var n = Number(CONFIG.CHAT_LIMIT);
    return isFinite(n) && n > 0 ? Math.floor(n) : 20;
  }

  /* ---------------------------------------------------------------- SHA-256 */

  var SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function rotr(x, n) {
    return (x >>> n) | (x << (32 - n));
  }

  function sha256HexFallback(bytes) {
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var len = bytes.length;
    var bitLen = len * 8;
    var padded = (((len + 1 + 8 + 63) >> 6) << 6);
    var buf = new Uint8Array(padded);
    buf.set(bytes);
    buf[len] = 0x80;
    var hi = Math.floor(bitLen / 0x100000000);
    var lo = bitLen >>> 0;
    buf[padded - 8] = (hi >>> 24) & 255;
    buf[padded - 7] = (hi >>> 16) & 255;
    buf[padded - 6] = (hi >>> 8) & 255;
    buf[padded - 5] = hi & 255;
    buf[padded - 4] = (lo >>> 24) & 255;
    buf[padded - 3] = (lo >>> 16) & 255;
    buf[padded - 2] = (lo >>> 8) & 255;
    buf[padded - 1] = lo & 255;

    var w = new Int32Array(64);
    for (var off = 0; off < padded; off += 64) {
      var t;
      for (t = 0; t < 16; t++) {
        w[t] = (buf[off + t * 4] << 24) | (buf[off + t * 4 + 1] << 16) | (buf[off + t * 4 + 2] << 8) | buf[off + t * 4 + 3];
      }
      for (t = 16; t < 64; t++) {
        var s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        var s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (t = 0; t < 64; t++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var temp1 = (h + S1 + ch + SHA256_K[t] + w[t]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + temp1) | 0;
        d = c; c = b; b = a; a = (temp1 + temp2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    var out = '';
    for (var i = 0; i < 8; i++) out += (H[i] >>> 0).toString(16).padStart(8, '0');
    return out;
  }

  function utf8Bytes(text) {
    if (window.TextEncoder) return new TextEncoder().encode(String(text));
    var s = unescape(encodeURIComponent(String(text)));
    var arr = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) arr[i] = s.charCodeAt(i);
    return arr;
  }

  async function sha256Hex(text) {
    var bytes = utf8Bytes(text);
    if (window.crypto && window.crypto.subtle) {
      try {
        var digest = await window.crypto.subtle.digest('SHA-256', bytes);
        var view = new Uint8Array(digest);
        var hex = '';
        for (var i = 0; i < view.length; i++) hex += view[i].toString(16).padStart(2, '0');
        return hex;
      } catch (err) {
        /* Web Crypto를 못 쓰는 환경이면 내장 구현으로 */
      }
    }
    return sha256HexFallback(bytes);
  }

  /* ---------------------------------------------------------------- Toast */

  function showToast(text) {
    var t = $('#toast');
    if (!t) return;
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  /* ---------------------------------------------------------------- Lock screen */

  function currentAuthHashes() {
    var ov = state.authOverride || {};
    return {
      invite: String(ov.inviteSha256 || CONFIG.INVITE_CODE_SHA256 || '').trim().toLowerCase(),
      pin: String(ov.pinSha256 || CONFIG.PIN_SHA256 || '').trim().toLowerCase()
    };
  }

  function setLockError(text) {
    var err = $('#lockError');
    if (!text) { err.hidden = true; err.textContent = ''; return; }
    err.hidden = false;
    err.textContent = text;
  }

  function renderLock() {
    var step1 = state.step === 1;
    $('#lockStep1').hidden = !step1;
    $('#lockStep2').hidden = step1;
    $('#lockBackBtn').hidden = step1;
    $('#dot1').classList.toggle('active', step1);
    $('#dot2').classList.toggle('active', !step1);
    $('#lockSub').textContent = step1 ? '초대 코드를 입력해 주세요' : 'PIN 번호를 입력해 주세요';
    $('#lockSubmitBtn').textContent = step1 ? '다음' : '입장하기';
    setLockError('');
  }

  function lockFail(message) {
    state.failCount += 1;
    if (state.failCount >= MAX_FAILS_BEFORE_WAIT) {
      state.failCount = 0;
      state.throttleUntil = Date.now() + FAIL_WAIT_MS;
      setLockError('잠시 후 다시 시도해 주세요. (' + Math.ceil(FAIL_WAIT_MS / 1000) + '초)');
    } else {
      setLockError(message);
    }
    var card = $('#lockCard');
    card.classList.remove('shake');
    void card.offsetWidth;
    card.classList.add('shake');
    if (state.step === 1) {
      $('#inviteInput').value = '';
      $('#inviteInput').focus();
    } else {
      $('#pinInput').value = '';
      $('#pinInput').focus();
    }
  }

  async function handleLockSubmit(e) {
    e.preventDefault();
    if (state.lockBusy) return;
    var now = Date.now();
    if (now < state.throttleUntil) {
      setLockError('잠시 후 다시 시도해 주세요. (' + Math.ceil((state.throttleUntil - now) / 1000) + '초)');
      return;
    }
    var isInvite = state.step === 1;
    var input = isInvite ? $('#inviteInput') : $('#pinInput');
    var raw = input.value.trim();
    if (!raw) {
      setLockError(isInvite ? '초대 코드를 입력해 주세요.' : 'PIN 번호를 입력해 주세요.');
      input.focus();
      return;
    }
    var hashes = currentAuthHashes();
    var expected = isInvite ? hashes.invite : hashes.pin;
    if (!expected) {
      setLockError('잠금 설정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
      return;
    }
    state.lockBusy = true;
    $('#lockSubmitBtn').disabled = true;
    var value = isInvite ? raw.toUpperCase() : raw;
    var digest = '';
    try {
      digest = await sha256Hex(value);
    } finally {
      state.lockBusy = false;
      $('#lockSubmitBtn').disabled = false;
    }
    if (digest === expected) {
      state.failCount = 0;
      state.throttleUntil = 0;
      if (isInvite) {
        state.step = 2;
        renderLock();
        $('#pinInput').focus();
      } else {
        unlockApp();
      }
    } else {
      lockFail(isInvite ? '초대 코드가 맞지 않아요.' : 'PIN 번호가 맞지 않아요.');
    }
  }

  function unlockApp() {
    try { localStorage.setItem(LS.unlocked, '1'); } catch (err) { /* private mode */ }
    state.unlocked = true;
    state.step = 1;
    $('#inviteInput').value = '';
    $('#pinInput').value = '';
    setLockError('');
    $('#lockScreen').hidden = true;
    $('#app').hidden = false;
    enterOffice();
  }

  function lockApp() {
    stopPolling();
    try { localStorage.removeItem(LS.unlocked); } catch (err) { /* ignore */ }
    state.unlocked = false;
    state.step = 1;
    state.dbAgents = {};
    state.chat = [];
    state.lastSyncAt = 0;
    state.syncState = state.dbUrl ? 'connecting' : 'off';
    closeAllModals();
    $('#app').hidden = true;
    $('#lockScreen').hidden = false;
    $('#inviteInput').value = '';
    $('#pinInput').value = '';
    renderLock();
    $('#inviteInput').focus();
  }

  /* ---------------------------------------------------------------- Settings */

  function normalizeDbUrl(u) {
    return String(u || '').trim().replace(/\/+$/, '');
  }

  function loadSettings() {
    var stored = null;
    try { stored = localStorage.getItem(LS.dbUrl); } catch (err) { stored = null; }
    var url = stored !== null ? stored : (CONFIG.FIREBASE_DB_URL || '');
    state.dbUrl = normalizeDbUrl(url);

    var ov = null;
    try { ov = JSON.parse(localStorage.getItem(LS.authOverride) || 'null'); } catch (err) { ov = null; }
    state.authOverride = (ov && typeof ov === 'object') ? ov : null;
  }

  function validDbUrl(url) {
    return /^https?:\/\/[^\s/]+/i.test(url);
  }

  function setDbTestResult(text, kind) {
    var node = $('#dbTestResult');
    node.textContent = text || '';
    node.dataset.kind = kind || '';
  }

  function handleSaveDb() {
    var raw = $('#dbUrlInput').value.trim();
    var url = normalizeDbUrl(raw);
    if (url && !validDbUrl(url)) {
      setDbTestResult('https:// 로 시작하는 Firebase URL을 입력해 주세요.', 'error');
      return;
    }
    try {
      if (url) localStorage.setItem(LS.dbUrl, url);
      else localStorage.setItem(LS.dbUrl, '');
    } catch (err) { /* ignore */ }
    var changed = url !== state.dbUrl;
    state.dbUrl = url;
    closeModal('#settingsModal');
    if (changed) {
      applyDbUrlChange();
      showToast(url ? 'DB URL을 저장했어요' : 'DB URL을 비웠어요');
    } else {
      showToast('저장했어요');
    }
  }

  async function handleTestDb() {
    var url = normalizeDbUrl($('#dbUrlInput').value);
    if (!validDbUrl(url)) {
      setDbTestResult('https:// 로 시작하는 Firebase URL을 입력해 주세요.', 'error');
      return;
    }
    var btn = $('#testDbBtn');
    btn.disabled = true;
    setDbTestResult('연결을 확인하고 있어요…', '');
    try {
      var res = await fetchJson(url + '/' + officePath() + '/state.json', null, 8000);
      if (res.ok) {
        setDbTestResult('연결 성공! 데이터를 읽을 수 있어요. (아직 아무것도 없으면 null이 돌아와요)', 'ok');
      } else if (res.status === 401 || res.status === 403) {
        setDbTestResult('서버에는 닿았지만 읽기 권한이 없어요(401/403). Firebase 규칙에서 /' + officePath() + ' 읽기를 허용해 주세요.', 'error');
      } else if (res.status === 404) {
        setDbTestResult('데이터베이스를 찾을 수 없어요(404). URL을 다시 확인해 주세요.', 'error');
      } else {
        setDbTestResult('응답 오류(' + res.status + '). URL을 확인해 주세요.', 'error');
      }
    } catch (err) {
      setDbTestResult('서버에 닿지 않아요. URL과 네트워크를 확인해 주세요.', 'error');
    } finally {
      btn.disabled = false;
    }
  }

  function handleClearDb() {
    $('#dbUrlInput').value = '';
    setDbTestResult('');
    showToast('입력칸을 비웠어요. 저장을 눌러야 반영돼요');
  }

  async function handleSaveLock() {
    var code = $('#newCodeInput').value.trim().toUpperCase();
    var pin = $('#newPinInput').value.trim();
    if (!code && !pin) {
      showToast('새 초대 코드나 새 PIN 번호 중 하나를 입력해 주세요');
      return;
    }
    if (code && !/^[A-Z0-9]{4,32}$/.test(code)) {
      showToast('초대 코드는 영문 대문자와 숫자 4~32자로 해 주세요');
      return;
    }
    if (pin && !/^\d{4,8}$/.test(pin)) {
      showToast('PIN 번호는 숫자 4~8자리로 해 주세요');
      return;
    }
    var current = currentAuthHashes();
    var ov = {
      inviteSha256: code ? await sha256Hex(code) : current.invite,
      pinSha256: pin ? await sha256Hex(pin) : current.pin
    };
    try { localStorage.setItem(LS.authOverride, JSON.stringify(ov)); } catch (err) { /* ignore */ }
    state.authOverride = ov;
    $('#newCodeInput').value = '';
    $('#newPinInput').value = '';
    showToast('잠금 설정을 바꿨어요. 다음 입장부터 적용돼요');
  }

  function handleResetLock() {
    try { localStorage.removeItem(LS.authOverride); } catch (err) { /* ignore */ }
    state.authOverride = null;
    $('#newCodeInput').value = '';
    $('#newPinInput').value = '';
    showToast('기본 잠금 설정으로 되돌렸어요');
  }

  /* ---------------------------------------------------------------- Firebase REST */

  async function fetchJson(url, options, timeoutMs) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, timeoutMs || requestTimeout());
    try {
      var opts = { cache: 'no-store', signal: ctrl.signal };
      if (options) {
        if (options.method) opts.method = options.method;
        if (options.headers) opts.headers = options.headers;
        if (options.body !== undefined) opts.body = options.body;
      }
      var res = await fetch(url, opts);
      var text = await res.text();
      var data = null;
      if (text) {
        try { data = JSON.parse(text); } catch (err) { data = null; }
      }
      return { ok: res.ok, status: res.status, data: data };
    } finally {
      clearTimeout(timer);
    }
  }

  function describeHttpError(status) {
    if (status === 401 || status === 403) {
      return 'Firebase 규칙에서 접근을 막고 있어요(권한 오류). 규칙에서 /' + officePath() + ' 읽기·쓰기를 허용했는지 확인해 주세요.';
    }
    if (status === 404) {
      return '데이터베이스를 찾을 수 없어요(404). 설정의 DB URL을 확인해 주세요.';
    }
    return 'Firebase 응답 오류(' + status + '). 잠시 후 다시 시도해 주세요.';
  }

  function parseTs(v) {
    if (typeof v === 'number' && isFinite(v)) return v < 1e11 ? Math.round(v * 1000) : v;
    if (typeof v === 'string' && v.trim()) {
      var s = v.trim();
      if (/^\d+$/.test(s)) return parseTs(Number(s));
      var t = Date.parse(s);
      return isNaN(t) ? 0 : t;
    }
    return 0;
  }

  function normalizeType(t) {
    var s = String(t || '').trim();
    if (!s) return '진행';
    return s;
  }

  function normalizeChat(data) {
    if (!data || typeof data !== 'object') return [];
    var items = [];
    Object.keys(data).forEach(function (key) {
      var v = data[key];
      if (!v || typeof v !== 'object') return;
      var ts = parseTs(v.ts !== undefined ? v.ts : v.timestamp);
      items.push({
        id: typeof v.id === 'string' && v.id ? v.id : key,
        type: normalizeType(v.type),
        from: String(v.from || 'unknown'),
        fromName: v.fromName ? String(v.fromName) : '',
        to: String(v.to || 'all'),
        text: String(v.text !== undefined && v.text !== null ? v.text : ''),
        ts: ts || 0
      });
    });
    items.sort(function (a, b) {
      return (a.ts - b.ts) || String(a.id).localeCompare(String(b.id));
    });
    return items;
  }

  function normalizeAgents(stateData) {
    if (stateData && typeof stateData === 'object' && stateData.agents && typeof stateData.agents === 'object') {
      return stateData.agents;
    }
    return {};
  }

  async function fetchAll(opts) {
    if (!state.dbUrl) {
      state.syncState = 'off';
      renderSyncUI();
      return;
    }
    if (state.fetching) return;
    state.fetching = true;
    var wasOnline = state.syncState === 'online';
    if (!wasOnline) {
      state.syncState = 'connecting';
      renderSyncUI();
    }
    var base = state.dbUrl + '/' + officePath();
    try {
      var results = await Promise.all([
        fetchJson(base + '/state.json'),
        fetchJson(base + '/chat.json')
      ]);
      var stateRes = results[0];
      var chatRes = results[1];
      if (!stateRes.ok || !chatRes.ok) {
        var bad = !stateRes.ok ? stateRes : chatRes;
        state.syncState = 'error';
        state.syncError = describeHttpError(bad.status);
      } else {
        state.dbAgents = normalizeAgents(stateRes.data);
        state.chat = normalizeChat(chatRes.data);
        state.syncState = 'online';
        state.syncError = '';
        state.lastSyncAt = Date.now();
      }
    } catch (err) {
      state.syncState = 'error';
      state.syncError = (err && err.name === 'AbortError')
        ? '응답이 너무 늦어요. 잠시 후 다시 시도해 주세요.'
        : '네트워크에 연결할 수 없어요. 인터넷과 DB URL을 확인해 주세요.';
    } finally {
      state.fetching = false;
    }
    renderSyncUI();
    rebuildTargetSelect();
    renderZones();
    renderChat();
    if (opts && opts.manual) {
      showToast(state.syncState === 'online' ? '새로고침 완료' : '새로고침 실패 — 상단 안내를 확인해 주세요');
    }
  }

  function startPolling() {
    stopPolling();
    if (!state.dbUrl) return;
    fetchAll();
    state.pollTimer = setInterval(function () {
      if (document.hidden || !state.unlocked || !state.dbUrl) return;
      fetchAll();
    }, pollInterval());
  }

  function stopPolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function applyDbUrlChange() {
    stopPolling();
    state.dbAgents = {};
    state.chat = [];
    state.lastSyncAt = 0;
    state.syncError = '';
    if (state.dbUrl) {
      state.syncState = 'connecting';
      startPolling();
    } else {
      state.syncState = 'off';
    }
    renderSyncUI();
    rebuildTargetSelect();
    renderZones();
    renderChat();
  }

  /* ---------------------------------------------------------------- Agents */

  function sanitizeColor(c) {
    var s = String(c || '').trim();
    return /^#[0-9a-fA-F]{3,8}$/.test(s) ? s : '';
  }

  function colorForId(id) {
    var sum = 0;
    var s = String(id || '');
    for (var i = 0; i < s.length; i++) sum = (sum + s.charCodeAt(i)) % 9973;
    return FALLBACK_COLORS[sum % FALLBACK_COLORS.length];
  }

  function collectAgents() {
    var defs = Array.isArray(CONFIG.DEFAULT_AGENTS) ? CONFIG.DEFAULT_AGENTS : [];
    var db = state.dbAgents || {};
    var list = [];
    var seen = {};
    defs.forEach(function (def) {
      if (!def || !def.id) return;
      seen[def.id] = true;
      list.push(buildAgent(def.id, def, db[def.id]));
    });
    Object.keys(db).forEach(function (id) {
      if (seen[id]) return;
      if (!db[id] || typeof db[id] !== 'object') return;
      list.push(buildAgent(id, null, db[id]));
    });
    return list;
  }

  function buildAgent(id, def, raw) {
    var d = def || {};
    var r = (raw && typeof raw === 'object') ? raw : null;
    function pick(key, fallback) {
      if (r && r[key] !== undefined && r[key] !== null && String(r[key]).trim() !== '') return String(r[key]);
      if (d[key] !== undefined && d[key] !== null && String(d[key]).trim() !== '') return String(d[key]);
      return fallback;
    }
    var name = pick('name', id);
    var color = sanitizeColor(pick('color', '')) || colorForId(id);
    var badge = pick('badge', '');
    if (!badge) badge = name.charAt(0) || '?';
    return {
      id: id,
      name: name,
      role: pick('role', ''),
      color: color,
      badge: Array.from(badge)[0] || '?',
      status: (r && r.status) ? String(r.status).trim().toLowerCase() : '',
      task: (r && r.task !== undefined && r.task !== null) ? String(r.task) : '',
      updatedAt: r ? parseTs(r.updatedAt) : 0,
      hasDbState: !!r
    };
  }

  function zoneOf(status) {
    if (status === 'work') return 'work';
    if (status === 'report') return 'report';
    return 'rest';
  }

  function statusLabel(status) {
    if (status === 'work') return '업무 중';
    if (status === 'report') return '전달·보고 중';
    if (status === 'idle' || status === 'rest') return '대기 중';
    return '상태 미등록';
  }

  function fmtClock(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  function fmtDateTime(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    return pad2(d.getMonth() + 1) + '.' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function fmtChatTime(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    var now = new Date();
    var sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    if (sameDay) return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    return fmtDateTime(ts);
  }

  function fmtRelative(ts) {
    if (!ts) return '';
    var diff = Date.now() - ts;
    if (diff < 45000 && diff > -45000) return '방금 전';
    if (diff < 0) {
      var ahead = Math.abs(diff);
      if (ahead < 3600000) return Math.max(1, Math.round(ahead / 60000)) + '분 후';
      return fmtDateTime(ts);
    }
    var min = Math.floor(diff / 60000);
    if (min < 60) return min + '분 전';
    var hr = Math.floor(min / 60);
    if (hr < 24) return hr + '시간 전';
    return fmtDateTime(ts);
  }

  function buildAgentCard(a, zone) {
    var card = el('article', 'agent-card');
    card.style.setProperty('--agent-color', a.color);
    card.dataset.status = a.status || 'unknown';
    card.dataset.agentId = a.id;

    var avatar = el('div', 'avatar');
    avatar.setAttribute('aria-hidden', 'true');
    avatar.appendChild(el('span', 'avatar-badge', a.badge));
    card.appendChild(avatar);

    var main = el('div', 'agent-main');
    var nameRow = el('div', 'agent-name-row');
    nameRow.appendChild(el('span', 'agent-name', a.name));
    nameRow.appendChild(el('span', 'status-pill', statusLabel(a.status)));
    main.appendChild(nameRow);

    if (a.role) main.appendChild(el('div', 'agent-role', a.role));

    if (zone === 'work' || zone === 'report') {
      var taskText = a.task ? (zone === 'work' ? '💻 ' : '📮 ') + a.task : (zone === 'work' ? '업무명이 아직 없어요' : '전달·보고 내용이 아직 없어요');
      var taskNode = el('div', 'agent-task', taskText);
      if (!a.task) taskNode.classList.add('is-empty');
      main.appendChild(taskNode);
    }

    var metaText;
    if (a.hasDbState && a.updatedAt) {
      metaText = '🕒 ' + fmtRelative(a.updatedAt) + ' 갱신';
    } else if (a.hasDbState) {
      metaText = '🕒 갱신 시각 정보 없음';
    } else if (state.dbUrl) {
      metaText = '아직 상태가 등록되지 않았어요';
    } else {
      metaText = 'DB를 연결하면 실시간 상태가 표시돼요';
    }
    var timeNode = el('div', 'agent-time', metaText);
    if (a.updatedAt) timeNode.title = fmtDateTime(a.updatedAt);
    main.appendChild(timeNode);

    card.appendChild(main);
    return card;
  }

  function renderZone(zone, agents) {
    var list = agents.filter(function (a) { return zoneOf(a.status) === zone; });
    var container = $('#zone' + zone.charAt(0).toUpperCase() + zone.slice(1));
    container.textContent = '';
    if (!list.length) {
      var empty = el('div', 'zone-empty');
      if (zone === 'work') empty.textContent = '🪑 아직 일하는 비서가 없어요. 책상이 비어 있어요.';
      else if (zone === 'report') empty.textContent = '📮 지금 전달·보고 중인 비서가 없어요.';
      else empty.textContent = agents.length ? '🛋️ 지금 휴게실이 비었어요. 모두 일하고 있어요!' : '아직 등록된 비서가 없어요.';
      container.appendChild(empty);
    } else {
      list.forEach(function (a) { container.appendChild(buildAgentCard(a, zone)); });
    }
    var countEl = $('#zone' + zone.charAt(0).toUpperCase() + zone.slice(1) + 'Count');
    if (countEl) countEl.textContent = String(list.length);
  }

  function renderZones() {
    var agents = collectAgents();
    renderZone('work', agents);
    renderZone('report', agents);
    renderZone('rest', agents);
  }

  /* ---------------------------------------------------------------- Chat */

  function senderInfo(m, agents) {
    var map = {};
    agents.forEach(function (a) { map[a.id] = a; });
    var isUser = m.from === 'user';
    var name = isUser ? '강건님' : (m.fromName || (map[m.from] ? map[m.from].name : m.from));
    var color = isUser ? '#d97706' : (map[m.from] ? map[m.from].color : colorForId(m.from));
    var toName;
    if (m.to === 'all') toName = '전체';
    else if (m.to === 'user') toName = '강건님';
    else toName = map[m.to] ? map[m.to].name : m.to;
    return { name: name, color: color, toName: toName, isUser: isUser };
  }

  function buildMessage(m, agents) {
    var info = senderInfo(m, agents);
    var row = el('div', 'msg ' + (info.isUser ? 'msg-user' : 'msg-agent'));
    row.style.setProperty('--msg-color', info.color);

    var meta = el('div', 'msg-meta');
    var cls = TYPE_CLASS[m.type] || 'other';
    meta.appendChild(el('span', 'type-tag type-' + cls, m.type));
    meta.appendChild(el('span', 'msg-route', info.name + ' → ' + info.toName));
    var timeNode = el('span', 'msg-time', fmtChatTime(m.ts));
    if (m.ts) timeNode.title = fmtDateTime(m.ts) + ' ' + fmtClock(m.ts);
    meta.appendChild(timeNode);
    row.appendChild(meta);

    row.appendChild(el('div', 'msg-text', m.text));
    return row;
  }

  function renderChat() {
    var box = $('#chatMessages');
    var limit = chatLimit();
    var filtered = state.chat.filter(function (m) {
      return state.chatFilter === 'all' || m.type === state.chatFilter;
    });
    var visible = filtered.slice(-limit);
    box.textContent = '';

    if (!visible.length) {
      var empty = el('div', 'chat-empty');
      if (!state.dbUrl) {
        empty.textContent = '⚙️ 설정에서 Firebase DB URL을 연결하면 비서들과 주고받은 업무 대화가 여기에 보여요.';
      } else if (state.chat.length && state.chatFilter !== 'all') {
        empty.textContent = '이 유형의 메시지는 아직 없어요.';
      } else {
        empty.textContent = '아직 올라온 업무 대화가 없어요. 지시 · 진행 · 완료 · 인계만 올라오는 곳이에요.';
      }
      box.appendChild(empty);
      return;
    }

    var agents = collectAgents();
    visible.forEach(function (m) { box.appendChild(buildMessage(m, agents)); });
    box.scrollTop = box.scrollHeight;

    var note = $('#chatLimitNote');
    if (note) note.textContent = '최근 ' + limit + '개 · 잡담 금지';
  }

  function rebuildTargetSelect() {
    var sel = $('#chatTo');
    if (!sel) return;
    var prev = sel.value || 'all';
    var agents = collectAgents();
    sel.textContent = '';
    var optAll = el('option', null, '전체');
    optAll.value = 'all';
    sel.appendChild(optAll);
    agents.forEach(function (a) {
      var o = el('option', null, a.name);
      o.value = a.id;
      sel.appendChild(o);
    });
    var exists = false;
    for (var i = 0; i < sel.options.length; i++) {
      if (sel.options[i].value === prev) { exists = true; break; }
    }
    sel.value = exists ? prev : 'all';
  }

  function updateChatFormEnabled() {
    var input = $('#chatText');
    var btn = $('#chatSendBtn');
    if (!input || !btn) return;
    var disabled = !state.dbUrl || state.sending;
    input.disabled = disabled;
    btn.disabled = disabled;
    btn.textContent = state.sending ? '보내는 중…' : '보내기';
    if (!state.dbUrl) {
      input.placeholder = 'Firebase URL을 설정하면 메시지를 보낼 수 있어요';
    } else {
      input.placeholder = '업무 지시를 입력해 주세요';
    }
  }

  async function handleChatSubmit(e) {
    e.preventDefault();
    if (!state.dbUrl) {
      showToast('먼저 ⚙️ 설정에서 Firebase URL을 연결해 주세요');
      return;
    }
    if (state.sending) return;
    var input = $('#chatText');
    var text = input.value.trim();
    if (!text) {
      showToast('보낼 내용을 입력해 주세요');
      input.focus();
      return;
    }
    if (text.length > 1000) {
      showToast('메시지는 1000자 이하로 보내 주세요');
      return;
    }
    var type = $('#chatType').value;
    var to = $('#chatTo').value || 'all';
    if (CHAT_TYPES.indexOf(type) < 0) {
      showToast('유형은 지시·진행·완료·인계 중에서 골라 주세요');
      return;
    }
    var now = Date.now();
    var id = String(now).padStart(13, '0') + '-' + Math.random().toString(36).slice(2, 8);
    var payload = { type: type, from: 'user', fromName: '강건', to: to, text: text, ts: now };

    state.sending = true;
    updateChatFormEnabled();
    try {
      var url = state.dbUrl + '/' + officePath() + '/chat/' + encodeURIComponent(id) + '.json';
      var res = await fetchJson(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }, 12000);
      if (!res.ok) {
        showToast(describeHttpError(res.status));
        return;
      }
      input.value = '';
      await fetchAll();
      showToast('전송 완료');
    } catch (err) {
      showToast('전송에 실패했어요. 인터넷 연결을 확인해 주세요.');
    } finally {
      state.sending = false;
      updateChatFormEnabled();
    }
  }

  /* ---------------------------------------------------------------- Sync UI */

  function renderSyncUI() {
    var pill = $('#syncPill');
    var pillText = $('#syncPillText');
    var setupBanner = $('#setupBanner');
    var errorBanner = $('#errorBanner');
    var dbOn = !!state.dbUrl;

    pill.dataset.state = state.syncState;
    if (!dbOn) pillText.textContent = '연결 전';
    else if (state.syncState === 'connecting') pillText.textContent = '연결 중…';
    else if (state.syncState === 'online') pillText.textContent = '실시간 연결';
    else if (state.syncState === 'error') pillText.textContent = '연결 오류';
    else pillText.textContent = '연결 전';

    var secs = Math.round(pollInterval() / 1000);
    pill.title = state.lastSyncAt
      ? '마지막 동기화 ' + fmtClock(state.lastSyncAt) + ' · ' + secs + '초마다 자동 갱신'
      : secs + '초마다 자동 갱신';

    setupBanner.hidden = dbOn;
    var showError = dbOn && state.syncState === 'error';
    errorBanner.hidden = !showError;
    if (showError) {
      var msg = state.syncError || '동기화 중 문제가 생겼어요.';
      if (state.lastSyncAt) msg += ' (마지막 성공 ' + fmtClock(state.lastSyncAt) + ')';
      $('#errorBannerText').textContent = msg;
    }
    var refreshBtn = $('#refreshBtn');
    if (refreshBtn) {
      refreshBtn.disabled = !dbOn;
      refreshBtn.classList.toggle('is-busy', state.fetching);
    }
    updateChatFormEnabled();
  }

  /* ---------------------------------------------------------------- Modals */

  function openModal(sel) {
    var m = $(sel);
    if (!m) return;
    m.hidden = false;
    document.body.classList.add('modal-open');
  }

  function closeModal(sel) {
    var m = $(sel);
    if (!m) return;
    m.hidden = true;
    if (!document.querySelector('.modal-backdrop:not([hidden])')) {
      document.body.classList.remove('modal-open');
    }
  }

  function closeAllModals() {
    var list = document.querySelectorAll('.modal-backdrop');
    for (var i = 0; i < list.length; i++) list[i].hidden = true;
    document.body.classList.remove('modal-open');
  }

  function renderGuide() {
    var src = $('#handoffGuideSource');
    var target = $('#guideText');
    if (src && target) target.textContent = src.textContent.trim();
  }

  async function copyGuide() {
    var text = $('#guideText').textContent;
    var ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch (err) {
      ok = legacyCopy(text);
    }
    showToast(ok ? '연동 안내문을 복사했어요' : '복사에 실패했어요. 길게 눌러 선택해 복사해 주세요.');
  }

  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  /* ---------------------------------------------------------------- Wiring */

  function isModalOpen(sel) {
    var m = $(sel);
    return !!(m && !m.hidden);
  }

  function bindEvents() {
    // Lock screen
    $('#lockForm').addEventListener('submit', handleLockSubmit);
    $('#lockBackBtn').addEventListener('click', function () {
      state.step = 1;
      $('#pinInput').value = '';
      renderLock();
      $('#inviteInput').focus();
    });

    // Header
    $('#lockBtn').addEventListener('click', lockApp);
    $('#refreshBtn').addEventListener('click', function () {
      if (!state.dbUrl) { showToast('먼저 ⚙️ 설정에서 Firebase URL을 연결해 주세요'); return; }
      fetchAll({ manual: true });
    });
    $('#settingsBtn').addEventListener('click', function () {
      $('#dbUrlInput').value = state.dbUrl;
      setDbTestResult('');
      $('#newCodeInput').value = '';
      $('#newPinInput').value = '';
      openModal('#settingsModal');
    });
    $('#guideBtn').addEventListener('click', function () {
      renderGuide();
      openModal('#guideModal');
    });
    $('#setupBannerBtn').addEventListener('click', function () {
      $('#dbUrlInput').value = state.dbUrl;
      setDbTestResult('');
      openModal('#settingsModal');
    });
    $('#retryBtn').addEventListener('click', function () { fetchAll({ manual: true }); });

    // Settings modal
    $('#saveDbBtn').addEventListener('click', handleSaveDb);
    $('#testDbBtn').addEventListener('click', handleTestDb);
    $('#clearDbBtn').addEventListener('click', handleClearDb);
    $('#saveLockBtn').addEventListener('click', handleSaveLock);
    $('#resetLockBtn').addEventListener('click', handleResetLock);
    $('#dbUrlInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); handleSaveDb(); }
    });

    // Guide modal
    $('#copyGuideBtn').addEventListener('click', copyGuide);

    // Modal close buttons / backdrop
    var closers = document.querySelectorAll('[data-close-modal]');
    for (var i = 0; i < closers.length; i++) {
      closers[i].addEventListener('click', function (e) {
        var backdrop = e.target.closest('.modal-backdrop');
        if (backdrop) closeModal('#' + backdrop.id);
      });
    }
    var backdrops = document.querySelectorAll('.modal-backdrop');
    for (var j = 0; j < backdrops.length; j++) {
      backdrops[j].addEventListener('mousedown', function (e) {
        if (e.target === this) closeModal('#' + this.id);
      });
    }
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (isModalOpen('#settingsModal')) closeModal('#settingsModal');
      else if (isModalOpen('#guideModal')) closeModal('#guideModal');
    });

    // Chat
    $('#chatForm').addEventListener('submit', handleChatSubmit);
    var chips = document.querySelectorAll('.filter-chip');
    for (var k = 0; k < chips.length; k++) {
      chips[k].addEventListener('click', function () {
        state.chatFilter = this.dataset.filter || 'all';
        var all = document.querySelectorAll('.filter-chip');
        for (var n = 0; n < all.length; n++) {
          all[n].setAttribute('aria-pressed', all[n].dataset.filter === state.chatFilter ? 'true' : 'false');
        }
        renderChat();
      });
    }

    // Tab visibility: pause while hidden, refresh right away when back
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && state.unlocked && state.dbUrl) fetchAll();
    });
  }

  function enterOffice() {
    renderGuide();
    renderSyncUI();
    rebuildTargetSelect();
    renderZones();
    renderChat();
    if (state.dbUrl) startPolling();
    else stopPolling();
  }

  function init() {
    loadSettings();
    renderGuide();
    bindEvents();
    var unlocked = false;
    try { unlocked = localStorage.getItem(LS.unlocked) === '1'; } catch (err) { unlocked = false; }
    if (unlocked) {
      state.unlocked = true;
      $('#lockScreen').hidden = true;
      $('#app').hidden = false;
      enterOffice();
    } else {
      state.unlocked = false;
      $('#app').hidden = true;
      $('#lockScreen').hidden = false;
      renderLock();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
