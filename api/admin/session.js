import { handler } from '../../lib/handler.js';
import { passwordSignIn, rpc } from '../../lib/supabase.js';
import { sessionCookies } from '../../lib/auth.js';
import { readBody, text } from '../../lib/validation.js';
import { send, ApiError, log } from '../../lib/response.js';

export default handler({
  GET: { name: 'session.get', auth: ['admin'], limit: 120, run: async (req, res, who) => send(res, 200, { email: who.email || null }) },
  POST: {
    name: 'session.login', limit: 5,
    run: async (req, res) => {
      const body = readBody(req);
      const email = text(body.email, 'email', 254);
      if (typeof body.password !== 'string' || !body.password || body.password.length > 200) throw new ApiError(400, 'VALIDATION_ERROR', 'password is required');
      const session = await passwordSignIn(email, body.password);
      if (!session?.user?.id || (await rpc('is_admin', { p_user: session.user.id })) !== true) {
        log('warn', 'auth.login_failed');
        throw new ApiError(401, 'UNAUTHORIZED', 'Invalid credentials or not an admin');
      }
      res.setHeader('Set-Cookie', sessionCookies(session.access_token, Math.min(session.expires_in || 3600, 3600)));
      log('info', 'auth.login', { user_id: session.user.id });
      send(res, 200, { email: session.user.email });
    },
  },
  DELETE: {
    name: 'session.logout', auth: ['admin'], limit: 30,
    run: async (req, res) => { res.setHeader('Set-Cookie', sessionCookies('', 0)); send(res, 200, { ok: true }); },
  },
});
