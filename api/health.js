import { environmentProblem } from '../lib/environment.js';
import { rpc } from '../lib/supabase.js';
import { send } from '../lib/response.js';

export default async function health(req, res) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return send(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' } }); }
  const problem = environmentProblem();
  let database = 'not_checked';
  if (!problem) database = await rpc('ping').then((ok) => (ok === true ? 'connected' : 'schema_missing'), () => 'unreachable');
  const ok = !problem && database === 'connected';
  send(res, ok ? 200 : 503, { status: ok ? 'ok' : 'unavailable', environment: process.env.APP_ENV === 'sandbox' ? 'sandbox' : 'invalid', database, version: '1.0.0' });
}
