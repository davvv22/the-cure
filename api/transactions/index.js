import { handler } from '../../lib/handler.js';
import { rpc } from '../../lib/supabase.js';
import { listQuery } from '../../lib/validation.js';
import { send } from '../../lib/response.js';

export default handler({
  GET: {
    name: 'transactions.list', auth: ['api', 'admin'], limit: 120,
    run: async (req, res) => send(res, 200, await rpc('list_records', { p: listQuery(req, 'transactions') })),
  },
});
