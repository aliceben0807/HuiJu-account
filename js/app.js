/* ============================================================================
   惠鉅機構每日收支入口 — 前端主程式
   - 登入：mock 模式＝白名單信箱模擬登入；firebase 模式＝Google 登入＋
     _worker.js 伺服器端 session（90 天），流程與藏闊房控平台一致。
   - 資料：HJStore（mock＝localStorage／正式＝Firestore），介面相同。
   - 核心邏輯（驗證／AI 建議／合計）在 ledger-core.js，與 Node 自我測試共用。
   ============================================================================ */
(function () {
  'use strict';
  var C = window.HJCore, S = window.HJStore, CFG = window.HJ_CONFIG;
  var store = null;
  var currentUser = null;   // { email }
  var currentRole = 'admin'; // admin／clerk／frontdesk（UI 過濾；把關在 Rules）
  var formDirection = 'in';
  var formPhotoDataUrl = '';

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function fmt(n) { return 'NT$' + Number(n || 0).toLocaleString('zh-Hant-TW'); }
  function todayStr() {
    var t = new Date();
    var m = ('0' + (t.getMonth() + 1)).slice(-2), d = ('0' + t.getDate()).slice(-2);
    return t.getFullYear() + '-' + m + '-' + d;
  }
  function nowIso() { return new Date().toISOString(); }
  var toastTimer = null;
  function toast(msg) {
    var el = $('toast'); el.textContent = msg; el.className = 'show';
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.className = ''; }, 2200);
  }

  /* ================= 資料初始化 ================= */
  function initStore() {
    if (CFG.MODE === 'firebase') {
      firebase.initializeApp(CFG.FIREBASE_CONFIG);
      store = new S.FirestoreStore(firebase);
      return store.init();
    }
    var adapter = new S.LocalStorageAdapter(CFG.MOCK_DB_KEY);
    store = new S.MockStore(adapter);
    if (adapter.load()) { store.init({}); return Promise.resolve(); }
    return fetch(https://script.google.com/a/macros/huijucon.com/s/AKfycbzdRhHdBjLcc2g0NHfwEk2RX2xrjbTvkIULlH4tRIELObetJfzy6RpIA_xkhEudIZs/exec).then(function (r) { return r.json(); }).then(function (seed) {
      store.init(seed);
    });
  }

  /* ================= 登入（mock） ================= */
  function mockSessionGet() {
    try { return JSON.parse(localStorage.getItem(CFG.MOCK_SESSION_KEY) || 'null'); } catch (e) { return null; }
  }
  function mockSessionSet(email) {
    if (email) localStorage.setItem(CFG.MOCK_SESSION_KEY, JSON.stringify({ email: email, at: Date.now() }));
    else localStorage.removeItem(CFG.MOCK_SESSION_KEY);
  }
  function mockLogin() {
    var email = String($('login-email').value || '').trim().toLowerCase();
    $('login-err').textContent = '';
    if (CFG.ALLOWED_EMAILS.indexOf(email) < 0) {
      $('login-err').textContent = '此帳號不在白名單內，無法登入。';
      return;
    }
    mockSessionSet(email);
    enterApp({ email: email });
  }

  /* ================= 登入（firebase，仿房控平台） ================= */
  function postSession(path, body) {
    return fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) { return r.json().catch(function () { return null; }); });
  }
  function firebaseLoginFlow(user) {
    return user.getIdToken().then(function (t) {
      return postSession('/api/session/login', { idToken: t });
    });
  }
  function firebaseRestore() {
    return postSession('/api/session/restore').then(function (res) {
      var el = $('login-diag');
      if (el) el.textContent += '｜restore 回應：' + (res ? (res.customToken ? '有 token' : '無 token') : '空');
      if (res && res.customToken) {
        return firebase.auth().signInWithCustomToken(res.customToken).catch(function (e) {
          if (el) el.textContent += '｜token 登入失敗：' + (e && e.message ? e.message : e);
          return null;
        });
      }
      return null;
    }).catch(function (e) {
      var el = $('login-diag');
      if (el) el.textContent += '｜restore 失敗：' + (e && e.message ? e.message : e);
      return null;
    });
  }
  function googleLogin() {
    // 改走伺服器端 OAuth（_worker.js /api/auth/google）：Firebase 官方 handler 的
    // 登入結果在 iOS Safari 等瀏覽器無法可靠傳回頁面，伺服器流程已實測可通。
    $('login-err-fb').textContent = '正在前往 Google 登入…';
    location.href = '/api/auth/google';
  }

  /* ================= 進／出主畫面 ================= */
  function showLogin() {
    $('view-login').classList.remove('hidden');
    $('view-app').classList.add('hidden');
    var isMock = CFG.MODE === 'mock';
    $('login-mock').classList.toggle('hidden', !isMock);
    $('login-firebase').classList.toggle('hidden', isMock);
    $('login-mode-note').textContent = isMock
      ? '本機測試模式（mock）'
      : '正式模式：Google 登入白名單＋伺服器端 session（90 天）';
    if (isMock && CFG.ALLOWED_EMAILS.length) $('login-email').value = CFG.ALLOWED_EMAILS[0];
  }
  function applyRoleUI() {
    var entities = C.roleEntities(currentRole);
    function scopeSelect(id, keepAll, allLabel) {
      var sel = $(id); if (!sel) return;
      var cur = sel.value;
      sel.innerHTML = '';
      if (keepAll) { var o = document.createElement('option'); o.value = ''; o.textContent = allLabel; sel.appendChild(o); }
      entities.forEach(function (k) {
        var op = document.createElement('option'); op.value = k; op.textContent = C.ENTITIES[k]; sel.appendChild(op);
      });
      if (cur && entities.indexOf(cur) >= 0) sel.value = cur;
    }
    scopeSelect('f-entity', false);
    scopeSelect('l-entity', true, '全部主體');
    scopeSelect('m-dim-entity', false);
    scopeSelect('m-cp-entity', true, '不限');
    if (entities.length && entities.indexOf($('f-entity').value) < 0) $('f-entity').value = entities[0];
    if (!C.roleCanManageMaster(currentRole)) {
      var mb = document.querySelector('button[data-tab="master"]');
      if (mb) mb.classList.add('hidden');
    }
  }
  function enterApp(user) {
    currentUser = user;
    currentRole = C.roleForEmail(user.email, CFG.ROLES) || 'admin';
    $('hdr-user').textContent = user.email;
    $('view-login').classList.add('hidden');
    $('view-app').classList.remove('hidden');
    applyRoleUI();
    resetForm();
    renderAll();
    switchTab('todo');
  }
  function logout() {
    if (CFG.MODE === 'mock') { mockSessionSet(null); location.reload(); return; }
    postSession('/api/session/logout').catch(function () {}).then(function () {
      return firebase.auth().signOut();
    }).then(function () { location.reload(); });
  }

  /* ================= 分頁籤 ================= */
  function switchTab(name) {
    document.querySelectorAll('nav.tabs button').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab') === name);
    });
    ['todo', 'new', 'pending', 'list', 'master'].forEach(function (t) {
      $('tab-' + t).classList.toggle('hidden', t !== name);
    });
    if (name === 'todo') renderTodo();
    if (name === 'pending') renderPending();
    if (name === 'list') renderList();
    if (name === 'master') renderMaster();
  }

  /* ================= 新增流水表單 ================= */
  function dimensionsOf(entity) {
    return store.list('dimensions').filter(function (d) { return d.entity === entity && d.active !== false; });
  }
  function fillDimensionSelect() {
    var entity = $('f-entity').value;
    var sel = $('f-dimension');
    sel.innerHTML = '';
    dimensionsOf(entity).forEach(function (d) {
      var o = document.createElement('option'); o.value = d.name; o.textContent = d.name; sel.appendChild(o);
    });
  }
  function fillCounterpartyList() {
    var dl = $('cp-list'); dl.innerHTML = '';
    store.list('counterparties').forEach(function (cp) {
      var o = document.createElement('option'); o.value = cp.name; dl.appendChild(o);
    });
  }
  function fillPayMethods() {
    var sel = $('f-paymethod'); sel.innerHTML = '';
    C.PAY_METHODS.forEach(function (m) {
      var o = document.createElement('option'); o.value = m; o.textContent = m; sel.appendChild(o);
    });
    sel.value = '匯款轉帳';
  }
  function fillBankAccounts() {
    var sel = $('f-account-bank'); sel.innerHTML = '<option value="">（現金免填）</option>';
    store.list('bankAccounts').filter(function (a) { return a.active !== false; }).forEach(function (a) {
      var o = document.createElement('option'); o.value = a.id; o.textContent = a.name; sel.appendChild(o);
    });
  }
  function fillAccountSelect(entity, selected) {
    var sel = $('f-account'); sel.innerHTML = '<option value="">（待人工指定）</option>';
    store.list('accounts').filter(function (a) { return a.entity === entity; }).forEach(function (a) {
      var o = document.createElement('option'); o.value = a.name; o.textContent = a.name; sel.appendChild(o);
    });
    if (selected) sel.value = selected;
  }
  function fillNatureSelect(selected) {
    var sel = $('f-nature'); sel.innerHTML = '';
    C.NATURES.forEach(function (n) {
      var o = document.createElement('option'); o.value = n; o.textContent = n; sel.appendChild(o);
    });
    if (selected) sel.value = selected;
  }
  function setDirection(dir) {
    formDirection = dir;
    $('f-dir-in').className = dir === 'in' ? 'on-in' : '';
    $('f-dir-out').className = dir === 'out' ? 'on-out' : '';
    toggleSvcFields();
  }
  function isSvcMode() { return $('f-entity').value === 'utilities' && formDirection === 'in'; }
  function fillSvcDimensions() {
    var sel = $('f-svc-dimension'); if (!sel) return; sel.innerHTML = '';
    dimensionsOf($('f-svc-entity').value).forEach(function (d) {
      var o = document.createElement('option'); o.value = d.name; o.textContent = d.name; sel.appendChild(o);
    });
  }
  function toggleSvcFields() {
    var box = $('svc-fields'); if (!box) return;
    var on = isSvcMode();
    box.classList.toggle('hidden', !on);
    if (on) {
      fillSvcDimensions();
      $('f-paymethod').value = '內部結算';
      fillAccountSelect('utilities', '內部服務收入');
      fillNatureSelect('損益');
    }
  }
  function currentFormFlow() {
    return {
      date: $('f-date').value,
      entity: $('f-entity').value,
      dimension: $('f-dimension').value,
      direction: formDirection,
      amount: Number($('f-amount').value),
      counterparty: String($('f-counterparty').value || '').trim(),
      payMethod: $('f-paymethod').value,
      accountId: $('f-account-bank').value || '',
      summary: String($('f-summary').value || '').trim()
    };
  }
  function refreshSuggestion() {
    if (isSvcMode()) { $('f-suggest-text').textContent = '內部結算：科目固定「內部服務收入」，送出後自動產生對方部門的「水電服務費」草稿。'; return; }
    var f = currentFormFlow();
    var s = C.suggest(f, { counterparties: store.list('counterparties'), rules: store.list('rules') });
    $('f-suggest-text').textContent = (s.account ? '建議科目：' + s.account + '（' + s.nature + '）' : '尚無建議科目') + ' — ' + s.reason;
    fillAccountSelect(f.entity, s.account);
    fillNatureSelect(s.nature);
  }
  function resetForm() {
    $('f-date').value = todayStr();
    $('f-amount').value = ''; $('f-counterparty').value = ''; $('f-summary').value = '';
    $('f-photo').value = ''; formPhotoDataUrl = ''; var sh = $('f-svc-hours'); if (sh) sh.value = '';
    $('f-photo-preview').classList.add('hidden'); $('f-photo-preview').src = '';
    $('f-err').textContent = '';
    setDirection('in');
    fillDimensionSelect(); fillCounterpartyList(); fillPayMethods(); fillBankAccounts();
    refreshSuggestion();
  }
  function handlePhoto(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var max = 1024, w = img.width, h = img.height;
        if (w > max || h > max) { var r = max / Math.max(w, h); w = Math.round(w * r); h = Math.round(h * r); }
        var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        formPhotoDataUrl = cv.toDataURL('image/jpeg', 0.8);
        var pv = $('f-photo-preview'); pv.src = formPhotoDataUrl; pv.classList.remove('hidden');
        $('f-photo-hint').textContent = '已附上憑證照片（本機測試存於瀏覽器；正式版上傳雲端儲存）。';
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }
  function saveFlow() {
    var f = currentFormFlow();
    if (isSvcMode()) {
      var svcEntity = $('f-svc-entity').value;
      var svcDim = $('f-svc-dimension').value;
      var base = { date: f.date, entity: f.entity, dimension: f.dimension, direction: f.direction, amount: f.amount, counterparty: C.ENTITIES[svcEntity], payMethod: '內部結算', accountId: '', summary: f.summary };
      var errsS = C.validateFlow(base);
      if (!svcDim) errsS.push('服務維度必填');
      if (errsS.length) { $('f-err').textContent = errsS.join('\n'); return; }
      $('f-err').textContent = '';
      var drafts = C.buildInternalPair({ date: f.date, amount: f.amount, summary: f.summary, hours: String($('f-svc-hours').value || '').trim(), serviceEntity: svcEntity, serviceDimension: svcDim });
      var idsS = store.list('flows').map(function (x) { return x.id; });
      drafts.forEach(function (d) {
        var fl = {
          id: C.genFlowId(d.date, idsS),
          date: d.date, entity: d.entity, dimension: d.dimension,
          direction: d.direction, amount: d.amount,
          counterparty: d.counterparty, payMethod: d.payMethod, accountId: '',
          summary: d.summary,
          voucherDataUrl: '', voucherName: '', flags: [],
          suggestedAccount: d.account, suggestedNature: d.nature, suggestionReason: '內部結算自動產生（水電部服務紀錄）',
          account: d.account, nature: d.nature,
          source: d.source, status: '待確認', voucherRef: '',
          createdAt: nowIso(), createdBy: currentUser.email,
          updatedAt: nowIso(), updatedBy: currentUser.email,
          confirmedBy: '', confirmedAt: ''
        };
        idsS.push(fl.id);
        store.put('flows', fl);
      });
      toast('已新增內部結算 2 筆（水電部收入＋' + C.ENTITIES[svcEntity] + '費用），送待確認');
      resetForm();
      updatePendingBadge();
      return;
    }
    var errs = C.validateFlow(f);
    if (errs.length) { $('f-err').textContent = errs.join('\n'); return; }
    $('f-err').textContent = '';
    var s = C.suggest(f, { counterparties: store.list('counterparties'), rules: store.list('rules') });
    var ids = store.list('flows').map(function (x) { return x.id; });
    var flow = {
      id: C.genFlowId(f.date, ids),
      date: f.date, entity: f.entity, dimension: f.dimension,
      direction: f.direction, amount: f.amount,
      counterparty: f.counterparty, payMethod: f.payMethod, accountId: f.accountId,
      summary: f.summary,
      voucherDataUrl: formPhotoDataUrl || '',
      voucherName: formPhotoDataUrl ? 'voucher.jpg' : '',
      flags: formPhotoDataUrl ? [] : ['缺憑證'],
      suggestedAccount: s.account, suggestedNature: s.nature, suggestionReason: s.reason,
      account: $('f-account').value || s.account,
      nature: $('f-nature').value || s.nature,
      source: '拍照上傳',
      status: '待確認',
      voucherRef: '',
      createdAt: nowIso(), createdBy: currentUser.email,
      updatedAt: nowIso(), updatedBy: currentUser.email,
      confirmedBy: '', confirmedAt: ''
    };
    store.put('flows', flow);
    toast('已新增流水 ' + flow.id + '，送待確認');
    resetForm();
    updatePendingBadge();
  }

  /* ================= 待確認 ================= */
  function statusTag(st) {
    var cls = st === '已確認' ? 'st-confirmed' : st === '已退回' ? 'st-returned' : 'st-pending';
    return '<span class="tag ' + cls + '">' + esc(st) + '</span>';
  }
  function flowCard(f, actionsHtml) {
    var dirTxt = f.direction === 'in' ? '進帳' : '出帳';
    var amtCls = f.direction === 'in' ? 'amt-in' : 'amt-out';
    var html = '<div class="flow">'
      + '<div class="f-top"><span class="f-amt ' + amtCls + '">' + (f.direction === 'in' ? '＋' : '－') + fmt(f.amount) + '</span>'
      + '<span class="tag">' + esc(C.ENTITIES[f.entity]) + '・' + esc(f.dimension) + '</span>'
      + statusTag(f.status)
      + (f.flags && f.flags.length ? '<span class="tag st-returned">' + esc(f.flags.join('、')) + '</span>' : '')
      + '</div>'
      + '<div class="f-meta">' + esc(f.date) + '｜' + dirTxt + '｜對象：' + esc(f.counterparty)
      + '｜' + esc(f.payMethod) + '<br>摘要：' + esc(f.summary)
      + '<br>科目：<b>' + esc(f.account || '（未指定）') + '</b>（' + esc(f.nature) + '）'
      + '<br><span class="hint">AI 建議：' + esc(f.suggestedAccount || '無') + ' — ' + esc(f.suggestionReason || '') + '</span>'
      + '<br><span class="hint">' + esc(f.id) + '｜登錄：' + esc(f.createdBy) + '</span></div>'
      + (f.voucherDataUrl ? '<img class="thumb" src="' + f.voucherDataUrl + '" alt="憑證">' : '')
      + (actionsHtml || '')
      + '</div>';
    return html;
  }
  function updatePendingBadge() {
    var n = store.list('flows').filter(function (f) { return f.status === '待確認'; }).length;
    var b = $('pending-badge');
    b.textContent = n; b.classList.toggle('hidden', n === 0);
  }
  var ROLE_LABELS = { boss: '老闆', accounting: '會計', 'admin-manager': '行政主管', 'dept-head': '單位主管' };
  function logApproval(targetId, action) {
    store.put('approvals', {
      id: 'ap-' + Date.now() + '-' + Math.floor(Math.random() * 100000),
      targetType: 'flow', targetId: targetId, action: action,
      actor: currentUser.email, at: nowIso()
    });
  }
  function renderTodo() {
    if (!$('todo-approve')) return;
    var flows = store.list('flows');
    var chain = C.chainFor(store.list('approvalChains'), 'flow-confirm');
    var me = currentUser ? currentUser.email : '';
    var toApprove = flows.filter(function (f) {
      return f.status === '待確認' && chain && C.canApprove(me, chain, f.amount, f.createdBy, CFG.APPROVER_ROLES);
    }).sort(function (a, b) { return a.createdAt < b.createdAt ? -1 : 1; });
    $('todo-approve').innerHTML = toApprove.length
      ? '<p class="hint">共 ' + toApprove.length + ' 筆等您確認（到「待確認」頁處理）：</p>' + toApprove.slice(0, 5).map(function (f) { return flowCard(f, ''); }).join('')
      : '<p class="hint">目前沒有等您確認的流水。</p>';
    var mine = flows.filter(function (f) { return f.createdBy === me; })
      .sort(function (a, b) { return a.createdAt > b.createdAt ? -1 : 1; });
    var nP = mine.filter(function (f) { return f.status === '待確認'; }).length;
    var nR = mine.filter(function (f) { return f.status === '已退回'; }).length;
    $('todo-mine').innerHTML = '<p class="hint">待確認 ' + nP + ' 筆／已退回 ' + nR + ' 筆／共 ' + mine.length + ' 筆</p>'
      + (mine.length ? mine.slice(0, 5).map(function (f) { return flowCard(f, ''); }).join('') : '<p class="hint">您還沒有送出過流水。</p>');
    var logCard = $('todo-log-card');
    if (C.roleCanConfirm(currentRole)) {
      logCard.classList.remove('hidden');
      var logs = store.list('approvals').slice().sort(function (a, b) { return a.at > b.at ? -1 : 1; }).slice(0, 8);
      $('todo-log').innerHTML = logs.length
        ? logs.map(function (l) {
            return '<p style="margin:4px 0">' + esc(String(l.at || '').slice(0, 16).replace('T', ' ')) + '｜' + esc(l.actor || '') + ' 對流水 ' + esc(l.targetId || '') + '：<b>' + esc(l.action || '') + '</b></p>';
          }).join('')
        : '<p class="hint">尚無簽核紀錄。</p>';
    } else {
      logCard.classList.add('hidden');
    }
  }
  function renderChains() {
    var box = $('master-chains');
    if (!box) return;
    var chains = store.list('approvalChains');
    if (!chains.length) { box.innerHTML = '<p class="hint">尚無簽核設定。</p>'; return; }
    box.innerHTML = chains.map(function (c) {
      var lines = (c.tiers || []).map(function (t, i) {
        var roles = (t.roles || []).map(function (r) { return ROLE_LABELS[r] || r; }).join(' → ');
        var range = (c.tiers.length > 1)
          ? (t.upTo === null || t.upTo === undefined ? '超過 NT$' + fmt(c.tiers[i - 1].upTo) : (i === 0 ? 'NT$' + fmt(t.upTo) + ' 以下' : 'NT$' + fmt(c.tiers[i - 1].upTo) + '～' + fmt(t.upTo)))
          : '全部金額';
        return '<p style="margin:4px 0">' + range + '：' + esc(roles) + (c.mode === 'sequential' && t.roles.length > 1 ? '（依序簽核）' : '（任一人簽核）') + '</p>';
      }).join('');
      return '<p style="margin:8px 0 2px"><b>' + esc(c.formLabel || c.formType) + '</b></p>' + lines
        + (c.note ? '<p class="hint">' + esc(c.note) + '</p>' : '');
    }).join('');
  }
  function renderPending() {
    var flows = store.list('flows');
    var pending = flows.filter(function (f) { return f.status === '待確認'; })
      .sort(function (a, b) { return a.createdAt < b.createdAt ? -1 : 1; });
    var returned = flows.filter(function (f) { return f.status === '已退回'; });
    var box = $('pending-list');
    var chain = C.chainFor(store.list('approvalChains'), 'flow-confirm');
    if (!pending.length) box.innerHTML = '<p class="hint">目前沒有待確認的流水。</p>';
    else {
      box.innerHTML = pending.map(function (f) {
        var opts = store.list('accounts').filter(function (a) { return a.entity === f.entity; })
          .map(function (a) {
            return '<option value="' + esc(a.name) + '"' + (a.name === f.account ? ' selected' : '') + '>' + esc(a.name) + '</option>';
          }).join('');
        var mine = f.createdBy === currentUser.email;
        var actions = mine
          ? '<p class="hint">本人送出的流水，依權責分離須由其他會計或老闆確認。</p>'
          : (C.roleCanConfirm(currentRole) && (!chain || C.canApprove(currentUser.email, chain, f.amount, f.createdBy, CFG.APPROVER_ROLES))) ? '<div class="f-actions">'
          + '<select id="pa-' + f.id + '"><option value="">（科目不變）</option>' + opts + '</select>'
          + '<button class="btn btn-primary btn-sm" data-act="confirm" data-id="' + f.id + '">確認</button>'
          + '<button class="btn btn-danger btn-sm" data-act="return" data-id="' + f.id + '">退回</button>'
          + '</div>' : '';
        return flowCard(f, actions);
      }).join('');
    }
    var rbox = $('returned-list');
    if (!returned.length) rbox.innerHTML = '<p class="hint">沒有已退回的流水。</p>';
    else {
      rbox.innerHTML = returned.map(function (f) {
        var actions = (f.createdBy === currentUser.email)
          ? '<div class="f-actions"><button class="btn btn-ghost btn-sm" data-act="resend" data-id="' + f.id + '">重新送確認</button></div>' : '';
        return flowCard(f, actions);
      }).join('');
    }
    updatePendingBadge();
  }
  function pendingAction(act, id) {
    if (act !== 'resend' && !C.roleCanConfirm(currentRole)) { toast('您的權限不能確認或退回流水'); return; }
    if (act !== 'resend') {
      var chain = C.chainFor(store.list('approvalChains'), 'flow-confirm');
      var target = store.get('flows', id);
      if (chain && target && !C.canApprove(currentUser.email, chain, target.amount, target.createdBy, CFG.APPROVER_ROLES)) {
        toast('依簽核設定，您不能簽核這筆流水'); return;
      }
    }
    var f = store.get('flows', id);
    if (!f) return;
    if (act === 'confirm') {
      var sel = $('pa-' + id);
      if (sel && sel.value) {
        f.account = sel.value;
        var acc = store.list('accounts').filter(function (a) { return a.entity === f.entity && a.name === sel.value; })[0];
        if (acc) f.nature = acc.nature;
      }
      if (!f.account) { toast('尚未指定科目，請先選科目再確認'); return; }
      f.status = '已確認'; f.confirmedBy = currentUser.email; f.confirmedAt = nowIso();
      logApproval(id, '確認');
      toast('已確認 ' + id);
    } else if (act === 'return') {
      f.status = '已退回'; logApproval(id, '退回'); toast('已退回 ' + id);
    } else if (act === 'resend') {
      f.status = '待確認'; logApproval(id, '重新送確認'); toast('已重新送確認 ' + id);
    }
    f.updatedAt = nowIso(); f.updatedBy = currentUser.email;
    store.put('flows', f);
    renderPending();
  }

  /* ================= 流水列表 ================= */
  function renderList() {
    var date = $('l-date').value || todayStr();
    var entityFilter = $('l-entity').value;
    var statusFilter = $('l-status').value;
    var flows = store.list('flows');
    var sum = C.summarize(flows, date);
    var kpis = C.ENTITY_KEYS.filter(function (k) { return C.roleEntities(currentRole).indexOf(k) >= 0; }).map(function (k) {
      var b = sum[k];
      return '<div class="kpi"><div class="k-label">' + C.ENTITIES[k] + '（' + esc(date) + '）</div>'
        + '<div class="k-value">' + fmt(b.net) + '</div>'
        + '<div class="k-sub">進 ' + fmt(b.in) + '／出 ' + fmt(b.out) + '／' + b.count + ' 筆</div></div>';
    }).join('');
    kpis += '<div class="kpi"><div class="k-label">全部合計</div><div class="k-value">' + fmt(sum.total.net) + '</div>'
      + '<div class="k-sub">進 ' + fmt(sum.total.in) + '／出 ' + fmt(sum.total.out) + '／' + sum.total.count + ' 筆（不含已退回）</div></div>';
    $('l-kpis').innerHTML = kpis;

    var shown = flows.filter(function (f) {
      if (f.date !== date) return false;
      if (entityFilter && f.entity !== entityFilter) return false;
      if (statusFilter && f.status !== statusFilter) return false;
      return true;
    }).sort(function (a, b) { return a.createdAt < b.createdAt ? -1 : 1; });
    $('list-flows').innerHTML = shown.length
      ? shown.map(function (f) { return flowCard(f, ''); }).join('')
      : '<p class="hint">這一天沒有符合條件的流水。</p>';
  }

  /* ================= 主檔 ================= */
  function renderMaster() {
    var dims = store.list('dimensions');
    var html = C.ENTITY_KEYS.map(function (k) {
      var names = dims.filter(function (d) { return d.entity === k; }).map(function (d) { return esc(d.name); }).join('、');
      return '<p style="margin:4px 0"><b>' + C.ENTITIES[k] + '</b>：' + (names || '（無）') + '</p>';
    }).join('');
    $('master-dimensions').innerHTML = html;
    var cps = store.list('counterparties');
    $('master-counterparties').innerHTML = cps.length
      ? cps.map(function (cp) {
          return '<p style="margin:4px 0">' + esc(cp.name) + ' <span class="hint">預設：'
            + esc(cp.defaultEntity ? C.ENTITIES[cp.defaultEntity] : '不限主體') + '／'
            + esc(cp.defaultAccount || '無') + '（' + esc(cp.defaultNature || '待確認') + '）</span></p>';
        }).join('')
      : '<p class="hint">尚無對象主檔。</p>';
    renderChains();
  }
  function addDimension() {
    var entity = $('m-dim-entity').value;
    var name = String($('m-dim-name').value || '').trim();
    if (!name) { toast('請輸入維度名稱'); return; }
    var exists = store.list('dimensions').some(function (d) { return d.entity === entity && d.name === name; });
    if (exists) { toast('此維度已存在'); return; }
    store.put('dimensions', { id: 'dim-' + Date.now(), entity: entity, name: name, active: true });
    $('m-dim-name').value = '';
    fillDimensionSelect(); renderMaster(); toast('已新增維度：' + name);
  }
  function addCounterparty() {
    var name = String($('m-cp-name').value || '').trim();
    if (!name) { toast('請輸入對象名稱'); return; }
    var exists = store.list('counterparties').some(function (c) { return c.name === name; });
    if (exists) { toast('此對象已存在'); return; }
    store.put('counterparties', {
      id: 'cp-' + Date.now(), name: name,
      defaultEntity: $('m-cp-entity').value || null,
      defaultAccount: String($('m-cp-account').value || '').trim(),
      defaultNature: '待確認'
    });
    $('m-cp-name').value = ''; $('m-cp-account').value = '';
    fillCounterpartyList(); renderMaster(); toast('已新增對象：' + name);
  }

  function renderAll() { updatePendingBadge(); renderTodo(); }

  /* 重新整理：向伺服器重讀全部資料並重繪（主檔被改過、或想看最新狀態時用，不需登出） */
  function refreshData() {
    var dimBefore = $('f-dimension').value;
    var done = function () {
      fillDimensionSelect();
      if (dimBefore && Array.from($('f-dimension').options).some(function (o) { return o.value === dimBefore; })) {
        $('f-dimension').value = dimBefore;
      }
      fillCounterpartyList();
      renderPending(); renderList(); renderMaster(); renderTodo();
      updatePendingBadge();
      toast('已重新整理，資料為最新');
    };
    if (CFG.MODE === 'mock') { done(); return; }
    store.init().then(done).catch(function (e) {
      console.error(e);
      toast('重新整理失敗，請再試一次');
    });
  }

  /* ================= 事件綁定 ================= */
  function bind() {
    $('btn-mock-login').addEventListener('click', mockLogin);
    $('btn-google-login').addEventListener('click', googleLogin);
    $('btn-logout').addEventListener('click', logout);
    $('btn-refresh').addEventListener('click', refreshData);
    $('todo-go-pending').addEventListener('click', function () { switchTab('pending'); });
    $('todo-go-new').addEventListener('click', function () { switchTab('new'); });
    document.querySelectorAll('nav.tabs button').forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
    });
    $('f-entity').addEventListener('change', function () { fillDimensionSelect(); refreshSuggestion(); toggleSvcFields(); });
    $('f-svc-entity').addEventListener('change', fillSvcDimensions);
    ['f-counterparty', 'f-summary'].forEach(function (id) {
      $(id).addEventListener('input', refreshSuggestion);
    });
    $('f-dir-in').addEventListener('click', function () { setDirection('in'); });
    $('f-dir-out').addEventListener('click', function () { setDirection('out'); });
    $('f-photo').addEventListener('change', function () { handlePhoto(this.files && this.files[0]); });
    $('btn-save-flow').addEventListener('click', saveFlow);
    $('tab-pending').addEventListener('click', function (ev) {
      var btn = ev.target.closest('button[data-act]');
      if (btn) pendingAction(btn.getAttribute('data-act'), btn.getAttribute('data-id'));
    });
    $('l-date').addEventListener('change', renderList);
    $('l-entity').addEventListener('change', renderList);
    $('l-status').addEventListener('change', renderList);
    $('btn-add-dimension').addEventListener('click', addDimension);
    $('btn-add-counterparty').addEventListener('click', addCounterparty);
  }

  /* ================= 啟動 ================= */
  document.addEventListener('DOMContentLoaded', function () {
    window.__appBooted = 'yes';
    bind();
    var errMatch = /[?&]err=([a-z0-9]+)/.exec(location.search);
    if (errMatch) {
      $('login-err-fb').textContent = errMatch[1] === 'denied'
        ? '此帳號不在白名單內，無法登入。'
        : '登入失敗（代碼：' + errMatch[1] + '），請再試一次。';
      history.replaceState(null, '', location.pathname);
    }
    $('l-date').value = todayStr();
    if (CFG.MODE === 'mock') {
      initStore().then(function () {
        var sess = mockSessionGet();
        if (sess && CFG.ALLOWED_EMAILS.indexOf(sess.email) >= 0) enterApp({ email: sess.email });
        else showLogin();
      }).catch(function (e) { console.error(e); showLogin(); });
      return;
    }
    /* 正式模式：先註冊登入狀態監聽，登入成功後才載入 Firestore 資料。
       （舊版先載資料再註冊監聽：未登入時資料讀取被 Rules 拒絕，監聽永遠沒註冊，
       登入永遠無法完成——2026-12-22 查出的根本原因。） */
    function diag(msg) {
      var el = $('login-diag');
      if (el) el.textContent += '｜' + msg;
      console.log('[diag]', msg);
    }
    diag('程式啟動');
    if (typeof firebase === 'undefined') { diag('Firebase SDK 未載入'); showLogin(); return; }
    firebase.initializeApp(CFG.FIREBASE_CONFIG);
    diag('Firebase 已初始化');
    store = new S.FirestoreStore(firebase);
    var storeReady = null;
    function ensureStore() {
      if (!storeReady) {
        storeReady = store.init().then(function () { return seedIfEmpty(); });
      }
      return storeReady;
    }
    function seedIfEmpty() {
      var need = ['dimensions', 'counterparties', 'rules', 'accounts', 'bankAccounts', 'approvalChains']
        .filter(function (coll) { return store.list(coll).length === 0; });
      if (!need.length) return Promise.resolve();
      return fetch('seed.json').then(function (r) { return r.json(); }).then(function (seed) {
        need.forEach(function (coll) {
          (seed[coll] || []).forEach(function (item) { store.put(coll, item); });
        });
      }).catch(function (e) { console.error('種子匯入失敗', e); });
    }
    firebase.auth().setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(function () {});
    firebase.auth().onAuthStateChanged(function (user) {
      diag(user ? '登入狀態：有使用者' : '登入狀態：無使用者');
      if (user) {
        if (CFG.ALLOWED_EMAILS.indexOf(user.email) < 0) {
          $('login-err-fb').textContent = '此帳號不在白名單內。';
          firebase.auth().signOut();
          showLogin();
          return;
        }
        store.setScope({ role: C.roleForEmail(user.email, CFG.ROLES) || 'admin', email: user.email });
        firebaseLoginFlow(user).then(function () { diag('session 已確認'); return ensureStore(); }).then(function () {
          diag('資料載入完成');
          enterApp({ email: user.email });
        }).catch(function (e) {
          console.error(e);
          diag('進入失敗：' + (e && e.message ? e.message : e));
          $('login-err-fb').textContent = '登入失敗：' + (e && e.message ? e.message : e);
          showLogin();
        });
      } else {
        diag('嘗試以通行證恢復');
        firebaseRestore().then(function (u) {
          diag(u ? '恢復成功' : '恢復無結果');
          if (!u) showLogin();
        });
      }
    });
  });
})();
