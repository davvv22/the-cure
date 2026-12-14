import { handler } from '../../lib/handler.js';
import { rpc } from '../../lib/supabase.js';
import { readBody, UUID } from '../../lib/validation.js';
import { send, ApiError, log } from '../../lib/response.js';

const ERRORS = {
  NOT_FOUND: [404, 'Invoice not found'],
  INVOICE_EXPIRED: [409, 'Invoice has expired'],
  INVALID_STATE: [409, 'Only PENDING invoices can be simulated'],
};

export default handler({
  POST: {
    name: 'admin.simulate', auth: ['admin'], limit: 30,
    run: async (req, res, who) => {
      // handler() already refuses every request unless APP_ENV=sandbox
      const { invoice_id: id } = readBody(req);
      if (typeof id !== 'string' || !UUID.test(id)) throw new ApiError(400, 'VALIDATION_ERROR', 'invoice_id must be a UUID');
      const result = await rpc('simulate_paid', { p_id: id, p_actor: who.actor });
      if (result.error) {
        log('warn', 'invoice.transition_refused', { invoice_id: id, code: result.error });
        throw new ApiError(ERRORS[result.error][0], result.error, ERRORS[result.error][1]);
      }
      log('info', 'invoice.simulated_paid', { invoice_id: id });
      send(res, 200, { simulated: true, data: result });
    },
  },
});
