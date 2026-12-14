import { randomUUID, createHash } from 'node:crypto';
import { environmentProblem } from './environment.js';
import { assertSameOrigin, authenticate } from './auth.js';
import { rpc } from './supabase.js';
import { ApiError, send, log } from './response.js';

// routes: { GET: { auth: ['api','admin'] | null, limit, run } }
export function handler(routes) {
  return async (req, res) => {
    const requestId = randomUUID();
    res.setHeader('X-Request-Id', requestId);
    try {
      const route = routes[req.method];
      if (!route) {
        res.setHeader('Allow', Object.keys(routes).join(', '));
        throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      }
      const problem = environmentProblem();
      if (problem) {
        log('error', 'environment.invalid', { requestId, problem });
        throw new ApiError(503, 'ENVIRONMENT_INVALID', 'Server is not configured for sandbox operation');
      }
      assertSameOrigin(req);
      // Vercel sets x-forwarded-for itself, so clients cannot choose their bucket there.
      const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
      const bucket = createHash('sha256').update(`${route.name}:${ip}`).digest('hex');
      if ((await rpc('hit_rate_limit', { p_bucket: bucket, p_limit: route.limit || 60, p_seconds: 60 })) !== true) {
        res.setHeader('Retry-After', '60');
        throw new ApiError(429, 'RATE_LIMITED', 'Too many requests');
      }
      const who = route.auth ? await authenticate(req, route.auth) : null;
      await route.run(req, res, who);
    } catch (error) {
      const known = error instanceof ApiError;
      if (!known) log('error', 'api.error', { requestId, name: error.name });
      send(res, known ? error.status : 500, {
        error: { code: known ? error.code : 'INTERNAL_ERROR', message: known ? error.message : 'Unexpected error', request_id: requestId },
      });
    }
  };
}
