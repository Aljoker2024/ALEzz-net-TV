import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { pool } from './db.js';

export const OWNER_EMAIL = 'mohammed5062020@gmail.com';
const SESSION_COOKIE = 'webdev_app_session';
const OAUTH_COOKIE = 'ezznet_oauth_nonce';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function constantTimeEqual(leftValue, rightValue) {
  const left = Buffer.from(String(leftValue || ''));
  const right = Buffer.from(String(rightValue || ''));
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

function cookieValue(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const index = part.indexOf('=');
    if (index < 0 || part.slice(0, index).trim() !== name) continue;
    const value = part.slice(index + 1).trim();
    try { return decodeURIComponent(value); } catch { return value; }
  }
  return '';
}

function originIsSecure(origin) {
  return new URL(origin).protocol === 'https:';
}

function safeOrigin(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !localHttp) return null;
  if (url.origin !== value || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
  return url.origin;
}

function requestMatchesOrigin(req, expectedOrigin) {
  const requestOrigin = req.get('origin') || '';
  if (requestOrigin === expectedOrigin) return true;
  const internalPreviewProxy = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(requestOrigin);
  if (!internalPreviewProxy) return false;
  try { return new URL(req.get('referer') || '').origin === expectedOrigin; } catch { return false; }
}

function setCookie(res, name, value, origin, maxAge) {
  const secure = originIsSecure(origin);
  res.cookie(name, value, {
    httpOnly: true,
    secure,
    sameSite: secure ? 'none' : 'lax',
    path: name === OAUTH_COOKIE ? '/api/auth/callback' : '/',
    maxAge
  });
}

function clearCookie(res, name, origin) {
  const secure = origin ? originIsSecure(origin) : true;
  res.clearCookie(name, {
    httpOnly: true,
    secure,
    sameSite: secure ? 'none' : 'lax',
    path: name === OAUTH_COOKIE ? '/api/auth/callback' : '/'
  });
}

function csrfForSession(rawSession) {
  return createHmac('sha256', rawSession).update('ezznet-admin-csrf-v1').digest('hex');
}

function verifyPreviewJwt(token) {
  const secret = process.env.MANUS_JWT_SECRET;
  const projectId = process.env.MANUS_PROJECT_ID;
  if (!secret || !projectId) return null;
  const parts = String(token).split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (header.alg !== 'HS256') return null;
    const expected = createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest();
    const actual = Buffer.from(parts[2], 'base64url');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    const expiration = Number(payload.exp);
    if (!Number.isFinite(expiration) || expiration <= Math.floor(Date.now() / 1000)) return null;
    if (String(payload.appId) !== String(projectId) || typeof payload.openId !== 'string' || !payload.openId) return null;
    return payload;
  } catch {
    return null;
  }
}

async function resolveAdmin(req) {
  const raw = cookieValue(req, SESSION_COOKIE);
  if (!raw) return null;
  const tokenHash = sha256(raw);
  const [sessionRows] = await pool.execute(
    `SELECT a.id, a.open_id, a.email, a.display_name, s.oauth_origin
     FROM admin_sessions s JOIN admin_accounts a ON a.id = s.admin_id
     WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP(3) LIMIT 1`,
    [tokenHash]
  );
  if (sessionRows.length) {
    const session = sessionRows[0];
    if (String(session.email).trim().toLowerCase() !== OWNER_EMAIL) return null;
    return { raw, origin: session.oauth_origin, user: { email: session.email, name: session.display_name || session.email }, type: 'database-session' };
  }

  const claims = verifyPreviewJwt(raw);
  if (!claims) return null;
  const [ownerRows] = await pool.execute(
    'SELECT id, open_id, email, display_name FROM admin_accounts WHERE open_id = ? LIMIT 1',
    [claims.openId]
  );
  if (!ownerRows.length || String(ownerRows[0].email).trim().toLowerCase() !== OWNER_EMAIL) return null;
  return { raw, origin: null, user: { email: ownerRows[0].email, name: ownerRows[0].display_name || ownerRows[0].email }, type: 'preview-session' };
}

export function handleOAuthStart(req, res) {
  const origin = safeOrigin(req.body?.origin);
  if (!origin || !requestMatchesOrigin(req, origin)) {
    return res.status(400).json({ error: 'تعذر بدء تسجيل الدخول من هذا المصدر.' });
  }
  const portal = process.env.MANUS_OAUTH_PORTAL_URL;
  const projectId = process.env.MANUS_PROJECT_ID;
  if (!portal || !projectId) return res.status(503).json({ error: 'تسجيل Manus غير مهيأ لهذا المشروع.' });

  const nonce = randomBytes(32).toString('hex');
  const redirectUri = new URL('/api/auth/callback', origin).toString();
  const state = Buffer.from(JSON.stringify({ redirectUri, nonce })).toString('base64url');
  setCookie(res, OAUTH_COOKIE, nonce, origin, 5 * 60 * 1000);

  const authorization = new URL(`${String(portal).replace(/\/+$/, '')}/app-auth`);
  authorization.searchParams.set('appId', projectId);
  authorization.searchParams.set('redirectUri', redirectUri);
  authorization.searchParams.set('state', state);
  authorization.searchParams.set('responseType', 'code');
  return res.json({ authorizationUrl: authorization.toString() });
}

async function postOAuth(method, body) {
  const base = process.env.MANUS_OAUTH_API_URL;
  if (!base) throw new Error('oauth_api_missing');
  const response = await fetch(`${String(base).replace(/\/+$/, '')}/webdev.v1.WebDevAuthPublicService/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  let result;
  try { result = await response.json(); } catch { throw new Error('oauth_invalid_response'); }
  if (!response.ok || result?.error) throw new Error('oauth_request_failed');
  return result;
}

async function findOrCreateOwner(openId, email, name) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      'SELECT id, open_id, email, display_name FROM admin_accounts WHERE open_id = ? OR email = ? FOR UPDATE',
      [openId, OWNER_EMAIL]
    );
    if (rows.length) {
      const matched = rows.find(row => String(row.email).trim().toLowerCase() === OWNER_EMAIL && String(row.open_id) === openId);
      if (!matched || rows.length !== 1) {
        await connection.rollback();
        return null;
      }
      await connection.execute('UPDATE admin_accounts SET display_name = ?, last_login_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [name || email, matched.id]);
      await connection.commit();
      return matched.id;
    }
    const [insert] = await connection.execute(
      'INSERT INTO admin_accounts (open_id, email, display_name) VALUES (?, ?, ?)',
      [openId, email, name || email]
    );
    await connection.commit();
    return insert.insertId;
  } catch (error) {
    await connection.rollback();
    if (error?.code === 'ER_DUP_ENTRY') return null;
    throw error;
  } finally {
    connection.release();
  }
}

export async function handleOAuthCallback(req, res) {
  let state;
  try {
    state = JSON.parse(Buffer.from(String(req.query.state || ''), 'base64url').toString('utf8'));
  } catch {
    return res.status(400).send('طلب تسجيل الدخول غير صالح. أعد المحاولة من صفحة الإدارة.');
  }

  const callback = (() => { try { return new URL(state.redirectUri); } catch { return null; } })();
  const origin = callback ? safeOrigin(callback.origin) : null;
  const nonce = cookieValue(req, OAUTH_COOKIE);
  clearCookie(res, OAUTH_COOKIE, origin || 'https://invalid.example');
  if (!origin || !callback || callback.origin !== origin || callback.pathname !== '/api/auth/callback' || callback.search || callback.hash || !state.nonce || !constantTimeEqual(nonce, state.nonce)) {
    return res.status(400).send('انتهت صلاحية تسجيل الدخول أو لم يطابق الطلب. أعد المحاولة.');
  }
  if (req.query.error || typeof req.query.code !== 'string' || !req.query.code) {
    return res.redirect(303, '/admin.html?auth_error=cancelled');
  }

  try {
    const token = await postOAuth('ExchangeToken', {
      clientId: process.env.MANUS_PROJECT_ID,
      grantType: 'authorization_code',
      code: req.query.code,
      redirectUri: callback.toString()
    });
    if (typeof token.accessToken !== 'string' || !token.accessToken) throw new Error('oauth_token_missing');
    const identity = await postOAuth('GetUserInfo', { accessToken: token.accessToken });
    const openId = String(identity.openId || '');
    const email = String(identity.email || '').trim().toLowerCase();
    const name = String(identity.name || '').trim();
    if (!openId || email !== OWNER_EMAIL) {
      return res.redirect(303, '/admin.html?auth_error=not-authorized');
    }

    const adminId = await findOrCreateOwner(openId, email, name);
    if (!adminId) return res.redirect(303, '/admin.html?auth_error=account-mismatch');
    const sessionToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await pool.execute(
      'INSERT INTO admin_sessions (token_hash, admin_id, oauth_origin, expires_at) VALUES (?, ?, ?, ?)',
      [sha256(sessionToken), adminId, origin, expiresAt]
    );
    setCookie(res, SESSION_COOKIE, sessionToken, origin, SESSION_TTL_MS);
    return res.redirect(303, '/admin.html');
  } catch {
    return res.redirect(303, '/admin.html?auth_error=login-failed');
  }
}

export async function handleAuthMe(req, res) {
  try {
    const session = await resolveAdmin(req);
    if (!session) return res.status(401).json({ authenticated: false });
    res.set('Cache-Control', 'no-store');
    return res.json({ authenticated: true, user: session.user, csrfToken: csrfForSession(session.raw) });
  } catch {
    return res.status(503).json({ authenticated: false, error: 'تعذر التحقق من الجلسة الآن.' });
  }
}

export function requireAdmin({ mutation = false } = {}) {
  return async (req, res, next) => {
    try {
      const session = await resolveAdmin(req);
      if (!session) return res.status(401).json({ error: 'تسجيل الدخول بحساب المالك مطلوب.' });
      req.admin = session.user;
      if (mutation) {
        const origin = req.get('origin');
        if (!origin || (session.origin && !requestMatchesOrigin(req, session.origin))) {
          return res.status(403).json({ error: 'رفض الطلب لحماية الجلسة.' });
        }
        const provided = req.get('x-csrf-token') || '';
        if (!constantTimeEqual(provided, csrfForSession(session.raw))) {
          return res.status(403).json({ error: 'انتهت صلاحية رمز حماية الطلب؛ حدّث صفحة الإدارة.' });
        }
      }
      return next();
    } catch {
      return res.status(503).json({ error: 'تعذر التحقق من صلاحيات الإدارة الآن.' });
    }
  };
}

export const requireOwnerMutation = requireAdmin({ mutation: true });

export async function handleLogout(req, res) {
  const raw = cookieValue(req, SESSION_COOKIE);
  const origin = safeOrigin(req.get('origin')) || 'https://invalid.example';
  if (raw) {
    try { await pool.execute('DELETE FROM admin_sessions WHERE token_hash = ?', [sha256(raw)]); } catch {}
  }
  clearCookie(res, SESSION_COOKIE, origin);
  return res.status(204).end();
}
