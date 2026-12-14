import { supabaseKey, publishableKey } from './environment.js';
import { ApiError, log } from './response.js';

const base = () => process.env.SUPABASE_URL.replace(/\/+$/, '');

async function call(path, options) {
  try {
    return await fetch(base() + path, { ...options, signal: AbortSignal.timeout(8000) });
  } catch (error) {
    log('error', 'database.unreachable', { reason: error.name });
    throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'Database is unavailable');
  }
}

// All database access is a parameterised Postgres function call: no SQL is built here.
export async function rpc(name, args = {}) {
  const key = supabaseKey();
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`; // legacy service_role JWT only
  const response = await call(`/rest/v1/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(args) });
  if (!response.ok) {
    log('error', 'database.error', { rpc: name, status: response.status });
    throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'Database is unavailable');
  }
  return response.json();
}

export async function passwordSignIn(email, password) {
  const response = await call('/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: { apikey: publishableKey(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return response.ok ? response.json() : null;
}

export async function getUser(accessToken) {
  const response = await call('/auth/v1/user', { headers: { apikey: publishableKey(), Authorization: `Bearer ${accessToken}` } });
  return response.ok ? response.json() : null;
}
