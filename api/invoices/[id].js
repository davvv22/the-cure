import { handler } from '../../lib/handler.js';
import { rpc } from '../../lib/supabase.js';
import { UUID } from '../../lib/validation.js';
import { send, ApiError } from '../../lib/response.js';

// Single-merchant MVP: the one API client owns every invoice.
export default handler({
  GET: {
    name: 'invoices.get', auth: ['api', 'admin'], limit: 120,
    run: async (req, res) => {
      const id = String(req.query?.id || '');
      const invoice = UUID.test(id) ? await rpc('get_invoice', { p_id: id }) : null;
      if (!invoice) throw new ApiError(404, 'NOT_FOUND', 'Invoice not found');
      send(res, 200, { data: invoice });
    },
  },
});
