/* ============================================================================
   惠鉅機構每日收支入口 — 前端設定
   ----------------------------------------------------------------------------
   MODE:
     'mock'     本機測試模式（目前預設）：模擬登入＋本機 mock 資料層
                （localStorage），不連任何雲端服務。
     'firebase' 正式模式：Firebase Auth（Google 登入）＋Firestore 直連，
                伺服器端 session 由 _worker.js 處理（90 天 cookie）。
                上線步驟見 ../../BUILD-STATUS.md；使用者完成控制台設定後，
                把 MODE 改為 'firebase' 並填入 FIREBASE_CONFIG 即可。
   ============================================================================ */
var HJ_CONFIG = {
  MODE: 'firebase',

  /* 正式模式用（上線時於 Firebase Console 註冊 Web App 後取得；
     這是公開識別碼、不是金鑰，安全靠 Auth＋Security Rules，同房控平台作法） */
  FIREBASE_CONFIG: {
    apiKey: 'AIzaSyChFcgqrTEIODYnRwO96Brht-t8xuBb9UY',
    authDomain: 'acct.tkuo.tw',
    projectId: 'huiju-accounting',
    storageBucket: 'huiju-accounting.firebasestorage.app',
    messagingSenderId: '282558537426',
    appId: '1:282558537426:web:14fcfdcd3630c70b58970b'
  },

  /* 登入白名單：只有名單內的 Google 帳號能登入（此處為前端提示用；
     真正把關在 _worker.js 與 firestore.rules，三處必須一致）。
     TODO: 三位會計（王佳雲、李雅婷、李念慈）的 Google 信箱待使用者
     提供後加入以下三處：本檔、_worker.js、firestore.rules。 */
  ALLOWED_EMAILS: [
    'aliceben@huijucon.com',
    'acnt08@huijucon.com',
    'ac01@huijucon.com',
    'acnt05@huijucon.com',
    'ac06@huijucon.com',
    'ac09@huijucon.com',
    'ac04@huijucon.com'
  ],

  /* 角色分工（與 _worker.js 的登入名單、firestore.rules 必須同步維護）：
     admin     老闆＋會計：全部主體可看可改、可確認／退回、可維護主檔。
     clerk     行政（水電服務紀錄登記）：只看／只能新增水電部流水與內部結算雙邊草稿，
               不能確認、不能看銀行帳戶主檔。慧琦的信箱取得後填入此清單。
     frontdesk 櫃檯：只看／只能新增飯店部流水，不能確認。櫃檯信箱取得後填入。
     新增 clerk／frontdesk 信箱時，也要同步加進 ALLOWED_EMAILS（登入名單）。 */
  ROLES: {
    admin: [
      'aliceben@huijucon.com',
      'acnt08@huijucon.com',
      'ac01@huijucon.com',
      'acnt05@huijucon.com'
    ],
    clerk: ['ac06@huijucon.com', 'ac09@huijucon.com', 'ac04@huijucon.com'],
    frontdesk: []
  },

  /* 簽核角色成員（電子簽核引擎用；簽核鏈定義在 seed 的 approvalChains，
     門檻與步驟存 Firestore，主檔頁可查閱）。dept-head 待各單位主管名單確定後填入。 */
  APPROVER_ROLES: {
    boss: ['aliceben@huijucon.com'],
    accounting: ['acnt08@huijucon.com', 'ac01@huijucon.com', 'acnt05@huijucon.com'],
    'admin-manager': ['ac06@huijucon.com', 'ac09@huijucon.com'],
    'dept-head': []
  },

  /* 本機 mock 模式的 localStorage 鍵名 */
  MOCK_DB_KEY: 'hj_acct_db_v1',
  MOCK_SESSION_KEY: 'hj_acct_mock_session'
};

if (typeof module !== 'undefined' && module.exports) module.exports = HJ_CONFIG;
