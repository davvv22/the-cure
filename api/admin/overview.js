import { handler } from '../../lib/handler.js';
import { rpc } from '../../lib/supabase.js';
import { send } from '../../lib/response.js';

export default handler({
  GET: {
    name: 'admin.overview', auth: ['admin'], limit: 120,
    run: async (req, res, who) => send(res, 200, {
      ...(await rpc('admin_overview')), environment: 'sandbox', database: 'connected', admin: who.email || who.actor,
      api_key_prefix: `${process.env.API_KEY.slice(0, 4)}…`, rotation_active: Boolean(process.env.API_KEY_PREVIOUS),
    }),
  },
});
