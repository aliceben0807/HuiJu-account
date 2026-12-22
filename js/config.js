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
    'acnt05@huijucon.com'
  ],

  /* 本機 mock 模式的 localStorage 鍵名 */
  MOCK_DB_KEY: 'hj_acct_db_v1',
  MOCK_SESSION_KEY: 'hj_acct_mock_session'
};

if (typeof module !== 'undefined' && module.exports) module.exports = HJ_CONFIG;
