// 惠鉅每日收支入口 — Cloudflare Pages 進階模式 Worker（伺服器端登入工作階段）
//
// 沿用藏闊房控平台（app.tkuo.tw）的已驗證模式：
//   iOS 主畫面 Web App 會清除 Firebase Auth 的本機登入狀態，改由伺服器發
//   HttpOnly cookie 當長期通行證（90 天），前端本機狀態遺失時憑 cookie
//   換 Firebase 自訂 Token 靜默登入。
//
// 路由：
//   POST /api/session/login    { idToken } → 驗證 ID Token＋白名單 → 設 hj_session cookie（90 天）
//   POST /api/session/restore  （帶 cookie）→ 驗證 → 回傳自訂 Token
//   POST /api/session/logout   → 清除 cookie
//   GET  /api/session/status   → { loggedIn, email? }
//   /__/auth/*                 → 代理至 Firebase auth handler（authDomain 走本站網域，解 iOS 回跳問題）
//   其他路徑                   → env.ASSETS.fetch(request)
//
// 上線前必須由使用者在 Cloudflare Pages 設定的環境變數（Secret）：
//   FIREBASE_SA_CLIENT_EMAIL  Firebase 服務帳號信箱
//   FIREBASE_SA_PRIVATE_KEY   服務帳號私鑰 PEM
//   SESSION_SECRET            簽 cookie 用的隨機長字串
// 並把下方 PROJECT_ID、WEB_API_KEY 改為新專案的值（WEB_API_KEY 為公開識別碼）。

const PROJECT_ID = 'huiju-accounting'; // TODO: 使用者建立 Firebase 專案後確認
const WEB_API_KEY = 'AIzaSyChFcgqrTEIODYnRwO96Brht-t8xuBb9UY'; // TODO: 同 frontend/js/config.js 的 apiKey
const ALLOWED_EMAILS = [
  'aliceben@huijucon.com',
  'acnt08@huijucon.com',
  'ac01@huijucon.com',
  'acnt05@huijucon.com',
  'ac06@huijucon.com',
  'ac09@huijucon.com',
  'ac04@huijucon.com'
  // TODO: 三位會計（王佳雲、李雅婷、李念慈）的 Google 信箱，待使用者提供後加入，
  //       並同步 frontend/js/config.js 與 firestore.rules 三處。
];
const GOOGLE_CLIENT_ID = '282558537426-rpbpqdeo57vpoii7iiivd0rasf4100so.apps.googleusercontent.com';
const COOKIE_NAME = 'hj_session';
const SESSION_MAX_AGE = 90 * 24 * 60 * 60; // 90 天（秒）

/* ---------- 小工具 ---------- */
function b64urlEncode(bytes) {
  let s = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  const bin = atob(str);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}
function jsonRes(obj, status, extraHeaders) {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  if (extraHeaders) for (const k in extraHeaders) headers[k] = extraHeaders[k];
  return new Response(JSON.stringify(obj), { status: status || 200, headers });
}
function cookieHeader(value, maxAge) {
  return COOKIE_NAME + '=' + value + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=' + maxAge;
}
function readCookie(request) {
  const raw = request.headers.get('Cookie') || '';
  const parts = raw.split(';');
  for (const p of parts) {
    const i = p.indexOf('=');
    if (i > 0 && p.slice(0, i).trim() === COOKIE_NAME) return p.slice(i + 1).trim();
  }
  return null;
}

/* ---------- cookie 工作階段（HS256） ---------- */
async function hmacKey(env) {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(env.SESSION_SECRET),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function signSession(env, email, uid) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64urlEncode(new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = b64urlEncode(new TextEncoder().encode(JSON.stringify(
    { email: email, uid: uid, iat: now, exp: now + SESSION_MAX_AGE })));
  const data = head + '.' + body;
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(env), new TextEncoder().encode(data));
  return data + '.' + b64urlEncode(sig);
}
async function verifySession(env, token) {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const data = parts[0] + '.' + parts[1];
  let ok = false;
  try {
    ok = await crypto.subtle.verify('HMAC', await hmacKey(env),
      b64urlDecode(parts[2]), new TextEncoder().encode(data));
  } catch (e) { return null; }
  if (!ok) return null;
  let payload;
  try { payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1]))); } catch (e) { return null; }
  if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
  if (ALLOWED_EMAILS.indexOf(payload.email) < 0) return null;
  return payload;
}

/* ---------- Firebase：驗證 ID Token / 簽發自訂 Token ---------- */
async function verifyIdToken(idToken) {
  const res = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + WEB_API_KEY, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: idToken })
  });
  if (!res.ok) return null;
  const data = await res.json();
  if (!data.users || !data.users[0]) return null;
  return { email: data.users[0].email, uid: data.users[0].localId };
}
async function mintCustomToken(env, uid) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64urlEncode(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const body = b64urlEncode(new TextEncoder().encode(JSON.stringify({
    iss: env.FIREBASE_SA_CLIENT_EMAIL,
    sub: env.FIREBASE_SA_CLIENT_EMAIL,
    aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
    iat: now, exp: now + 3600, uid: uid
  })));
  const data = head + '.' + body;
  let pem = String(env.FIREBASE_SA_PRIVATE_KEY || '').replace(/\\n/g, '\n');
  const b64 = pem.replace('-----BEGIN PRIVATE KEY-----', '').replace('-----END PRIVATE KEY-----', '').replace(/\s+/g, '');
  const key = await crypto.subtle.importKey('pkcs8', b64urlDecode(b64.replace(/-/g, '+').replace(/_/g, '/')).buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(data));
  return data + '.' + b64urlEncode(sig);
}

/* ---------- 伺服器端 Google OAuth 登入 ---------- */
/* Firebase 官方 handler 的登入結果在部分瀏覽器（iOS Safari、自動化瀏覽器）
   無法可靠傳回頁面，改由本 Worker 自己跑 OAuth 授權碼流程：
   /api/auth/google → Google 同意畫面 → /api/auth/callback 換 Token、
   以 signInWithIdp 建立／連結 Firebase 使用者、發 session cookie 回首頁；
   前端進站後走既有的 /api/session/restore 換自訂 Token 完成登入。 */
const OAUTH_STATE_COOKIE = 'hj_oauth_state';
function readNamedCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  const parts = raw.split(';');
  for (const p of parts) {
    const i = p.indexOf('=');
    if (i > 0 && p.slice(0, i).trim() === name) return p.slice(i + 1).trim();
  }
  return null;
}
async function handleAuth(request, env, url) {
  const origin = 'https://acct.tkuo.tw';
  if (url.pathname === '/api/auth/google') {
    const stateBytes = new Uint8Array(16);
    crypto.getRandomValues(stateBytes);
    const state = Array.from(stateBytes).map((b) => b.toString(16).padStart(2, '0')).join('');
    const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth'
      + '?client_id=' + encodeURIComponent(GOOGLE_CLIENT_ID)
      + '&redirect_uri=' + encodeURIComponent(origin + '/api/auth/callback')
      + '&response_type=code'
      + '&scope=' + encodeURIComponent('openid email profile')
      + '&state=' + state
      + '&prompt=select_account';
    return new Response(null, {
      status: 302,
      headers: {
        'Location': authUrl,
        'Set-Cookie': OAUTH_STATE_COOKIE + '=' + state + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600'
      }
    });
  }
  if (url.pathname === '/api/auth/callback') {
    const failWith = (why) => new Response(null, { status: 302, headers: { 'Location': '/?err=' + why } });
    const fail = failWith('auth');
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    if (!code || !state || state !== readNamedCookie(request, OAUTH_STATE_COOKIE)) return failWith('state');
    try {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code: code,
          client_id: GOOGLE_CLIENT_ID,
          client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET || '',
          redirect_uri: origin + '/api/auth/callback',
          grant_type: 'authorization_code'
        })
      });
      if (!tokenRes.ok) return failWith('token');
      const tokens = await tokenRes.json();
      if (!tokens.id_token) return failWith('token2');
      const infoRes = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(tokens.id_token));
      if (!infoRes.ok) return failWith('verify');
      const info = await infoRes.json();
      const email = String(info.email || '').toLowerCase();
      if (info.aud !== GOOGLE_CLIENT_ID || info.email_verified !== 'true') return failWith('verify2');
      if (ALLOWED_EMAILS.indexOf(email) < 0) {
        return new Response(null, { status: 302, headers: { 'Location': '/?err=denied' } });
      }
      const idpRes = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=' + WEB_API_KEY, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          postBody: 'id_token=' + tokens.id_token + '&providerId=google.com',
          requestUri: origin,
          returnIdpCredential: true,
          returnSecureToken: true
        })
      });
      if (!idpRes.ok) return failWith('idp');
      const idp = await idpRes.json();
      if (!idp.localId) return failWith('idp2');
      const session = await signSession(env, email, idp.localId);
      return new Response(null, {
        status: 302,
        headers: {
          'Location': '/',
          'Set-Cookie': cookieHeader(session, SESSION_MAX_AGE)
        }
      });
    } catch (e) {
      return fail;
    }
  }
  return jsonRes({ error: 'not_found' }, 404);
}

/* ---------- 路由 ---------- */
async function handleSession(request, env, url) {
  const path = url.pathname;
  try {
    if (path === '/api/session/login' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      if (!body || !body.idToken || typeof body.idToken !== 'string') return jsonRes({ error: 'bad_request' }, 400);
      const user = await verifyIdToken(body.idToken);
      if (!user || ALLOWED_EMAILS.indexOf(user.email) < 0) return jsonRes({ error: 'unauthorized' }, 401);
      const session = await signSession(env, user.email, user.uid);
      return jsonRes({ ok: true, email: user.email }, 200, { 'Set-Cookie': cookieHeader(session, SESSION_MAX_AGE) });
    }
    if (path === '/api/session/restore' && request.method === 'POST') {
      const payload = await verifySession(env, readCookie(request));
      if (!payload) return jsonRes({ error: 'no_session' }, 401);
      const customToken = await mintCustomToken(env, payload.uid);
      const renewed = await signSession(env, payload.email, payload.uid);
      return jsonRes({ customToken: customToken }, 200, { 'Set-Cookie': cookieHeader(renewed, SESSION_MAX_AGE) });
    }
    if (path === '/api/session/logout' && request.method === 'POST') {
      return jsonRes({ ok: true }, 200, { 'Set-Cookie': cookieHeader('', 0) });
    }
    if (path === '/api/session/status' && request.method === 'GET') {
      const payload = await verifySession(env, readCookie(request));
      if (!payload) return jsonRes({ loggedIn: false });
      return jsonRes({ loggedIn: true, email: payload.email });
    }
    return jsonRes({ error: 'not_found' }, 404);
  } catch (e) {
    return jsonRes({ error: 'server_error' }, 500);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.indexOf('/api/session/') === 0) return handleSession(request, env, url);
    if (url.pathname.indexOf('/api/auth/') === 0) return handleAuth(request, env, url);
    // Firebase 登入處理頁改走本站網域（authDomain=acct.tkuo.tw），避免 iOS Safari
    // 跨網域回跳時登入狀態遺失（房控平台已驗證的修法）。
    if (url.pathname.indexOf('/__/') === 0) {
      const target = 'https://' + PROJECT_ID + '.firebaseapp.com' + url.pathname + url.search;
      return fetch(target, { method: request.method, headers: request.headers, redirect: 'manual' });
    }
    return env.ASSETS.fetch(request);
  }
};
