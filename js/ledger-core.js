/* ============================================================================
   惠鉅機構每日收支入口 — 核心邏輯（純函式，瀏覽器與 Node 測試共用）
   - 流水欄位驗證
   - AI 分類建議（v1：規則庫骨架——對象主檔預設優先、關鍵字規則兜底）
   - 合計計算（依日期／主體彙總進出）
   設計依據：../../files/daily-cashflow-entry-design.md 第二、五節
   ============================================================================ */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.HJCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ENTITIES = { construction: '建設部', hotel: '飯店部', rental: '租賃部', utilities: '水電部' };
  var ENTITY_KEYS = ['construction', 'hotel', 'rental', 'utilities'];
  var PAY_METHODS = ['現金', '匯款轉帳', '支票', '刷卡', '平台撥款', '其他', '內部結算'];
  var ACCOUNT_REQUIRED_METHODS = ['匯款轉帳', '支票', '刷卡', '平台撥款'];
  var NATURES = ['損益', '資產負債', '代收代付', '待確認'];
  var SOURCES = ['拍照上傳', '銀行匯入', '系統餵入', '人工補登'];
  var STATUSES = ['待確認', '已確認', '已退回']; // 「已入帳」屬後續階段（傳票引擎）

  /* ---------- 流水編號：HJ-yyyyMMdd-XXXX（查重，最多 50 次，仿房控平台規則） ---------- */
  function genFlowId(dateStr, existingIds) {
    var taken = {};
    (existingIds || []).forEach(function (id) { taken[id] = true; });
    var ymd = String(dateStr || '').replace(/-/g, '');
    for (var i = 0; i < 50; i++) {
      var n = Math.floor(Math.random() * 10000);
      var s = ('0000' + n).slice(-4);
      var id = 'HJ-' + ymd + '-' + s;
      if (!taken[id]) return id;
    }
    var t = new Date();
    var hh = ('0' + t.getHours()).slice(-2), mm = ('0' + t.getMinutes()).slice(-2), ss = ('0' + t.getSeconds()).slice(-2);
    return 'HJ-' + ymd + '-' + hh + mm + ss;
  }

  /* ---------- 欄位驗證（回傳錯誤訊息陣列，空陣列＝通過） ---------- */
  function validateFlow(f) {
    var errs = [];
    if (!f) return ['沒有資料'];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date || '')) errs.push('日期必填，格式 yyyy-MM-dd');
    if (!ENTITIES[f.entity]) errs.push('主體必填（建設部／飯店部／租賃部／水電部）');
    if (!f.dimension || !String(f.dimension).trim()) errs.push('維度必填（工地／棟別／物件單位）');
    if (f.direction !== 'in' && f.direction !== 'out') errs.push('進／出必填');
    var amt = Number(f.amount);
    if (!isFinite(amt) || amt <= 0 || Math.floor(amt) !== amt) errs.push('金額必填，須為正整數（新台幣）');
    if (!f.counterparty || !String(f.counterparty).trim()) errs.push('對象必填');
    if (PAY_METHODS.indexOf(f.payMethod) < 0) errs.push('付款方式必填');
    if (ACCOUNT_REQUIRED_METHODS.indexOf(f.payMethod) >= 0 && !f.accountId) {
      errs.push('付款方式為' + f.payMethod + '時，帳戶必填');
    }
    if (!f.summary || !String(f.summary).trim()) errs.push('摘要必填');
    return errs;
  }

  /* ---------- AI 分類建議（v1 規則庫骨架） ----------
     順序（設計稿第五節「規則庫優先、模型判斷兜底」的 v1 實現）：
       1. 對象主檔預設（counterparties.defaultAccount）
       2. 關鍵字／對象規則（rules，priority 高者先；可限定主體）
       3. 兜底：性質「待確認」、科目空白，交人工指定（不猜）
     回傳 { account, nature, reason, matchedBy }                          */
  function suggest(f, ctx) {
    ctx = ctx || {};
    var counterparties = ctx.counterparties || [];
    var rules = ctx.rules || [];
    var i, cp, r;

    for (i = 0; i < counterparties.length; i++) {
      cp = counterparties[i];
      if (cp.name === f.counterparty && cp.defaultAccount) {
        if (!cp.defaultEntity || cp.defaultEntity === f.entity) {
          return {
            account: cp.defaultAccount,
            nature: cp.defaultNature || '待確認',
            reason: '對象主檔預設：' + cp.name + ' 歷來記「' + cp.defaultAccount + '」',
            matchedBy: 'counterparty'
          };
        }
      }
    }

    var sorted = rules.slice().sort(function (a, b) { return (b.priority || 0) - (a.priority || 0); });
    for (i = 0; i < sorted.length; i++) {
      r = sorted[i];
      if (r.entity && r.entity !== f.entity) continue;
      if (r.type === 'counterparty' && r.match === f.counterparty) {
        return { account: r.account, nature: r.nature || '待確認',
                 reason: '規則：對象「' + r.match + '」→ ' + r.account, matchedBy: 'rule' };
      }
      if (r.type === 'keyword' && f.summary && f.summary.indexOf(r.match) >= 0) {
        return { account: r.account, nature: r.nature || '待確認',
                 reason: '規則：摘要含「' + r.match + '」→ ' + r.account, matchedBy: 'rule' };
      }
    }

    return { account: '', nature: '待確認',
             reason: '無符合的規則，請人工指定科目（AI 不猜測）', matchedBy: 'none' };
  }

  /* ---------- 合計：指定日期、排除「已退回」，依主體彙總進／出／淨額 ---------- */
  function summarize(flows, dateStr) {
    var out = { date: dateStr, total: { in: 0, out: 0, net: 0, count: 0 } };
    ENTITY_KEYS.forEach(function (k) { out[k] = { in: 0, out: 0, net: 0, count: 0 }; });
    (flows || []).forEach(function (f) {
      if (f.date !== dateStr) return;
      if (f.status === '已退回') return;
      var amt = Number(f.amount) || 0;
      var bucket = out[f.entity];
      if (!bucket) return;
      if (f.direction === 'in') { bucket.in += amt; out.total.in += amt; }
      else if (f.direction === 'out') { bucket.out += amt; out.total.out += amt; }
      bucket.count++; out.total.count++;
    });
    ENTITY_KEYS.forEach(function (k) { out[k].net = out[k].in - out[k].out; });
    out.total.net = out.total.in - out.total.out;
    return out;
  }

  /* ---------- 內部結算：水電部服務紀錄 → 雙邊草稿（只做帳、無現金往來） ---------- */
  function buildInternalPair(input) {
    var svcName = ENTITIES[input.serviceEntity] || input.serviceEntity;
    var note = '內部結算' + (input.hours ? '・工時 ' + input.hours + ' 小時' : '');
    var summary = (input.summary || '') + '（' + note + '）';
    var a = {
      date: input.date, entity: 'utilities', dimension: '集團服務',
      direction: 'in', amount: input.amount,
      counterparty: svcName, payMethod: '內部結算', accountId: '',
      summary: summary, account: '內部服務收入', nature: '損益', source: '系統餵入'
    };
    var b = {
      date: input.date, entity: input.serviceEntity, dimension: input.serviceDimension,
      direction: 'out', amount: input.amount,
      counterparty: '水電部', payMethod: '內部結算', accountId: '',
      summary: summary, account: '水電服務費（內部）', nature: '損益', source: '系統餵入'
    };
    return [a, b];
  }

  /* ---------- 角色權限（UI 過濾用；真正把關在 Firestore Rules） ---------- */
  function roleForEmail(email, roles) {
    if (!email || !roles) return null;
    if ((roles.admin || []).indexOf(email) >= 0) return 'admin';
    if ((roles.clerk || []).indexOf(email) >= 0) return 'clerk';
    if ((roles.frontdesk || []).indexOf(email) >= 0) return 'frontdesk';
    return null;
  }
  function roleEntities(role) {
    if (role === 'admin') return ENTITY_KEYS.slice();
    if (role === 'clerk') return ['utilities'];
    if (role === 'frontdesk') return ['hotel'];
    return [];
  }
  function roleCanConfirm(role) { return role === 'admin'; }
  function roleCanManageMaster(role) { return role === 'admin'; }

  /* ---------- 電子簽核引擎（地基，2026-12-23） ---------- */
  function chainFor(chains, formType) {
    return (chains || []).filter(function (c) { return c.formType === formType; })[0] || null;
  }
  function tierFor(chain, amount) {
    if (!chain || !chain.tiers) return null;
    for (var i = 0; i < chain.tiers.length; i++) {
      var t = chain.tiers[i];
      if (t.upTo === null || t.upTo === undefined || amount <= t.upTo) return t;
    }
    return null;
  }
  function approverEmails(tier, roleMembers) {
    var out = [];
    if (!tier || !roleMembers) return out;
    (tier.roles || []).forEach(function (r) {
      (roleMembers[r] || []).forEach(function (e) { if (out.indexOf(e) < 0) out.push(e); });
    });
    return out;
  }
  /* 能否簽核：必須在該金額級距的簽核名單內，且不能簽核自己送出的單（權責分離） */
  function canApprove(email, chain, amount, submitterEmail, roleMembers) {
    if (!email || email === submitterEmail) return false;
    var tier = tierFor(chain, amount);
    if (!tier) return false;
    return approverEmails(tier, roleMembers).indexOf(email) >= 0;
  }

  return {
    ENTITIES: ENTITIES, ENTITY_KEYS: ENTITY_KEYS,
    PAY_METHODS: PAY_METHODS, ACCOUNT_REQUIRED_METHODS: ACCOUNT_REQUIRED_METHODS,
    NATURES: NATURES, SOURCES: SOURCES, STATUSES: STATUSES,
    genFlowId: genFlowId, validateFlow: validateFlow, buildInternalPair: buildInternalPair,
    roleForEmail: roleForEmail, roleEntities: roleEntities, roleCanConfirm: roleCanConfirm, roleCanManageMaster: roleCanManageMaster,
    chainFor: chainFor, tierFor: tierFor, approverEmails: approverEmails, canApprove: canApprove,
    suggest: suggest, summarize: summarize
  };
});
