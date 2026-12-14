import { createHash } from 'node:crypto';
import { ApiError } from './response.js';

const bad = (message) => new ApiError(400, 'VALIDATION_ERROR', message);
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const STATUSES = ['PENDING', 'EXPIRED', 'FAILED', 'PAID', 'PAID_SIMULATED'];

export function readBody(req) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json');
  }
  if (Number(req.headers['content-length'] || 0) > 10_000) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Body exceeds 10 KB');
  let body;
  try {
    body = req.body;
    if (typeof body === 'string' || Buffer.isBuffer(body)) body = JSON.parse(body.toString());
  } catch { throw bad('Malformed JSON'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Body must be a JSON object');
  if (Buffer.byteLength(JSON.stringify(body)) > 10_000) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Body exceeds 10 KB');
  return body;
}

export function text(value, name, max) {
  if (typeof value !== 'string') throw bad(`${name} is required`);
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (!clean || clean.length > max) throw bad(`${name} must be 1-${max} characters`);
  return clean;
}

export function invoiceInput(body, idempotencyKey) {
  const { amount } = body;
  if (!Number.isInteger(amount) || amount < 1 || amount > 1_000_000_000) throw bad('amount must be an integer in IDR from 1 to 1000000000');
  if (body.currency !== undefined && body.currency !== 'IDR') throw bad('only IDR is supported');
  const ttl = body.expires_in_minutes ?? 1440;
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > 10080) throw bad('expires_in_minutes must be 1-10080');
  const input = {
    amount,
    description: text(body.description, 'description', 500),
    external_reference: text(body.external_reference, 'external_reference', 100),
    customer_name: text(body.customer_name, 'customer_name', 120),
    customer_email: text(body.customer_email, 'customer_email', 254),
    ttl_minutes: ttl,
  };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.customer_email)) throw bad('customer_email is invalid');
  if (idempotencyKey !== undefined) {
    if (!/^[\x21-\x7e]{8,100}$/.test(idempotencyKey)) throw bad('Idempotency-Key must be 8-100 visible characters');
    input.idempotency_key = idempotencyKey;
    input.request_hash = createHash('sha256').update(JSON.stringify(input, Object.keys(input).filter((k) => k !== 'idempotency_key').sort())).digest('hex');
  }
  return input;
}

export function listQuery(req, kind) {
  const q = new URL(req.url, 'http://x').searchParams;
  const out = { kind };
  for (const key of ['page', 'page_size']) {
    const v = q.get(key);
    if (v === null) continue;
    if (!/^[1-9]\d{0,5}$/.test(v)) throw bad(`${key} must be a positive integer`);
    out[key] = Number(v);
  }
  const status = q.get('status');
  if (status) { if (!STATUSES.includes(status)) throw bad('unknown status'); out.status = status; }
  for (const key of ['from', 'to']) {
    const v = q.get(key);
    if (!v) continue;
    const date = new Date(v);
    if (!/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2}))?$/.test(v) || Number.isNaN(date.getTime())) throw bad(`${key} must be an ISO 8601 date`);
    if (v.length === 10 && key === 'to') date.setUTCDate(date.getUTCDate() + 1); // date-only "to" includes that day
    out[key] = date.toISOString();
  }
  const search = q.get('search');
  if (search) out.search = text(search, 'search', 100);
  return out;
}
