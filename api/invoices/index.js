import { handler } from '../../lib/handler.js';
import { rpc } from '../../lib/supabase.js';
import { readBody, invoiceInput, listQuery } from '../../lib/validation.js';
import { send, ApiError, log } from '../../lib/response.js';

const MESSAGES = {
  DUPLICATE_REFERENCE: 'external_reference already exists',
  IDEMPOTENCY_KEY_REUSED: 'Idempotency-Key was already used with a different payload',
};

export default handler({
  GET: {
    name: 'invoices.list', auth: ['admin'], limit: 120,
    run: async (req, res) => send(res, 200, await rpc('list_records', { p: listQuery(req, 'invoices') })),
  },
  POST: {
    name: 'invoices.create', auth: ['api', 'admin'], limit: 30,
    run: async (req, res, who) => {
      const input = invoiceInput(readBody(req), req.headers['idempotency-key']);
      const result = await rpc('create_invoice', { p: { ...input, actor: who.actor } });
      if (result.error) throw new ApiError(409, result.error, MESSAGES[result.error]);
      log('info', 'invoice.created', { invoice_id: result.invoice.id, replayed: result.replayed });
      if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
      send(res, result.replayed ? 200 : 201, { data: result.invoice });
    },
  },
});
