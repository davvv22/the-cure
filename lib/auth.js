import { createHash, timingSafeEqual, randomBytes } from 'node:crypto';
import { getUser, rpc } from './supabase.js';
import { ApiError, log } from './response.js';

const digest = (value) => createHash('sha256').update(String(value)).digest();
export const safeEqual = (a, b) => timingSafeEqual(digest(a), digest(b));

const bearer = (req) => /^Bearer (\S+)$/.exec(req.headers.authorization || '')?.[1];

export function cookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map((c) => {
    const i = c.indexOf('=');
    return i < 0 ? ['', ''] : [c.slice(0, i).trim(), c.slice(i + 1).trim()];
  }));
}

export function sessionCookies(token, maxAge) {
  const flags = `Path=/; SameSite=Strict; Secure; Max-Age=${maxAge}`;
  const csrf = token ? randomBytes(24).toString('hex') : '';
  return [`dp_session=${token}; HttpOnly; ${flags}`, `dp_csrf=${csrf}; ${flags}`];
}

export function assertSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return;
  let host;
  try { host = new URL(origin).host; } catch { host = null; }
  const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim());
  if (host !== req.headers.host && !allowed.includes(origin)) throw new ApiError(403, 'ORIGIN_NOT_ALLOWED', 'Origin not allowed');
}

async function sessionAdmin(req) {
  const token = cookies(req).dp_session;
  if (!token) return null;
  const user = await getUser(token);
  if (!user?.id || (await rpc('is_admin', { p_user: user.id })) !== true) return null;
  if (!['GET', 'HEAD'].includes(req.method)) {
    const sent = req.headers['x-csrf-token'];
    const expected = cookies(req).dp_csrf;
    if (!sent || !expected || !safeEqual(sent, expected)) throw new ApiError(403, 'CSRF_FAILED', 'Missing or invalid CSRF token');
    if (!req.headers.origin) throw new ApiError(403, 'ORIGIN_NOT_ALLOWED', 'Origin header required');
  }
  return { actor: `admin:${user.id}`, email: user.email };
}

// allow: 'api' (API_KEY bearer) and/or 'admin' (ADMIN_TOKEN bearer or Supabase session cookie)
export async function authenticate(req, allow) {
  const token = bearer(req);
  if (token) {
    if (allow.includes('api')) {
      const keys = [process.env.API_KEY, process.env.API_KEY_PREVIOUS].filter((k) => k && k.length >= 32);
      if (keys.some((k) => safeEqual(token, k))) return { actor: 'api-client' };
    }
    if (allow.includes('admin') && safeEqual(token, process.env.ADMIN_TOKEN)) return { actor: 'admin-token' };
  } else if (allow.includes('admin')) {
    const admin = await sessionAdmin(req);
    if (admin) return admin;
  }
  log('warn', 'auth.failed', { path: req.url?.split('?')[0] });
  throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required');
}
