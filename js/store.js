/* ============================================================================
   惠鉅機構每日收支入口 — 資料層
   ----------------------------------------------------------------------------
   對上層（app.js）只暴露一套介面，底層可換：
     - MockStore      本機測試：記憶體＋localStorage 持久化，種子資料 seed.json
     - FirestoreStore 正式模式：Firebase 用戶端 SDK 直連（同房控平台架構），
                      存取由 firestore.rules 的信箱白名單把關。
   Collections：flows（流水）/ dimensions（維度主檔）/ counterparties（對象主檔）
                rules（分類規則）/ accounts（科目主檔・暫行）/ bankAccounts（銀行帳戶主檔）
   ============================================================================ */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.HJStore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var COLLECTIONS = ['flows', 'dimensions', 'counterparties', 'rules', 'accounts', 'bankAccounts', 'approvalChains', 'approvals'];

  function deepCopy(o) { return JSON.parse(JSON.stringify(o)); }
  function emptyDb() {
    var db = {};
    COLLECTIONS.forEach(function (c) { db[c] = {}; });
    return db;
  }
  function seedToDb(seed) {
    var db = emptyDb();
    COLLECTIONS.forEach(function (c) {
      (seed[c] || []).forEach(function (item) { db[c][item.id] = deepCopy(item); });
    });
    return db;
  }

  /* ================= MockStore（本機測試） =================
     adapter: { load(): object|null, save(db) }
     Node 測試用 MemoryAdapter；瀏覽器用 LocalStorageAdapter。 */
  function MemoryAdapter() { this._db = null; }
  MemoryAdapter.prototype.load = function () { return this._db; };
  MemoryAdapter.prototype.save = function (db) { this._db = db; };

  function LocalStorageAdapter(key) { this.key = key; }
  LocalStorageAdapter.prototype.load = function () {
    try {
      var raw = localStorage.getItem(this.key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  };
  LocalStorageAdapter.prototype.save = function (db) {
    try { localStorage.setItem(this.key, JSON.stringify(db)); } catch (e) { /* 容量滿等錯誤不擋操作 */ }
  };

  function MockStore(adapter) {
    this.adapter = adapter;
    this.db = adapter.load() || null;
  }
  MockStore.prototype.init = function (seed) {
    if (!this.db) {
      this.db = seedToDb(seed || {});
      this.adapter.save(this.db);
    }
    return this;
  };
  MockStore.prototype._coll = function (coll) {
    if (!this.db) throw new Error('store not initialized');
    if (!this.db[coll]) this.db[coll] = {};
    return this.db[coll];
  };
  MockStore.prototype.list = function (coll) {
    var c = this._coll(coll);
    return Object.keys(c).map(function (k) { return deepCopy(c[k]); });
  };
  MockStore.prototype.get = function (coll, id) {
    var item = this._coll(coll)[id];
    return item ? deepCopy(item) : null;
  };
  MockStore.prototype.put = function (coll, obj) {
    if (!obj || !obj.id) throw new Error('put 需要 obj.id');
    this._coll(coll)[obj.id] = deepCopy(obj);
    this.adapter.save(this.db);
    return deepCopy(obj);
  };
  MockStore.prototype.remove = function (coll, id) {
    delete this._coll(coll)[id];
    this.adapter.save(this.db);
  };

  /* ================= FirestoreStore（正式模式） =================
     以房控平台相同模式：用戶端 compat SDK 直連、一次讀全部、本地篩選
     （目前規模數百至數千筆足夠；量大再改伺服器端查詢）。
     需在頁面先載入 firebase-app/auth/firestore compat SDK 並 initializeApp。 */
  function FirestoreStore(firebase) {
    this.fs = firebase.firestore();
    this.cache = null; // { coll: {id: obj} }
    this.scope = null;  // { role, email }：依角色限制載入範圍（與 Rules 對應）
  }
  FirestoreStore.prototype.setScope = function (scope) { this.scope = scope; };
  FirestoreStore.prototype.init = function () {
    var self = this, db = emptyDb();
    var jobs = COLLECTIONS.map(function (coll) { return self._loadCollection(coll, db); });
    return Promise.all(jobs).then(function () { self.cache = db; return self; });
  };
  FirestoreStore.prototype._loadCollection = function (coll, db) {
    var self = this, fs = this.fs;
    function collect(query) {
      return query.get().then(function (snap) {
        snap.forEach(function (doc) { db[coll][doc.id] = doc.data(); });
      }).catch(function (e) { console.warn('集合讀取略過（權限或網路）', coll, e && e.code); });
    }
    var role = this.scope && this.scope.role;
    if (coll === 'bankAccounts' && role && role !== 'admin') return Promise.resolve();
    if (coll === 'flows' && role === 'clerk') {
      return Promise.all([
        collect(fs.collection('flows').where('entity', '==', 'utilities')),
        collect(fs.collection('flows').where('createdBy', '==', this.scope.email))
      ]);
    }
    if (coll === 'flows' && role === 'frontdesk') {
      return collect(fs.collection('flows').where('entity', '==', 'hotel'));
    }
    return collect(fs.collection(coll));
  };
  FirestoreStore.prototype._coll = function (coll) {
    if (!this.cache) throw new Error('store not initialized');
    if (!this.cache[coll]) this.cache[coll] = {};
    return this.cache[coll];
  };
  FirestoreStore.prototype.list = function (coll) {
    var c = this._coll(coll);
    return Object.keys(c).map(function (k) { return deepCopy(c[k]); });
  };
  FirestoreStore.prototype.get = function (coll, id) {
    var item = this._coll(coll)[id];
    return item ? deepCopy(item) : null;
  };
  FirestoreStore.prototype.put = function (coll, obj) {
    if (!obj || !obj.id) throw new Error('put 需要 obj.id');
    this._coll(coll)[obj.id] = deepCopy(obj);
    // 非同步寫入 Firestore；失敗由呼叫端監聽（v1 先樂觀更新＋console 警告）
    this.fs.collection(coll).doc(obj.id).set(deepCopy(obj))
      .catch(function (e) { console.error('Firestore 寫入失敗', coll, obj.id, e); });
    return deepCopy(obj);
  };
  FirestoreStore.prototype.remove = function (coll, id) {
    delete this._coll(coll)[id];
    this.fs.collection(coll).doc(id).delete()
      .catch(function (e) { console.error('Firestore 刪除失敗', coll, id, e); });
  };

  return {
    COLLECTIONS: COLLECTIONS,
    MemoryAdapter: MemoryAdapter,
    LocalStorageAdapter: LocalStorageAdapter,
    MockStore: MockStore,
    FirestoreStore: FirestoreStore,
    seedToDb: seedToDb
  };
});
