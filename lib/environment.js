const REQUIRED = ['SUPABASE_URL', 'API_KEY', 'ADMIN_TOKEN'];

export const supabaseKey = () => process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
export const publishableKey = () => process.env.SUPABASE_PUBLISHABLE_KEY || supabaseKey();

// Checked inside every handler: serverless has no reliable startup hook.
export function environmentProblem() {
  if (process.env.APP_ENV !== 'sandbox') return 'APP_ENV must be "sandbox"';
  const missing = REQUIRED.filter((k) => !process.env[k]);
  if (!supabaseKey()) missing.push('SUPABASE_SECRET_KEY');
  if (missing.length) return `missing: ${missing.join(', ')}`;
  if (process.env.API_KEY.length < 32 || process.env.ADMIN_TOKEN.length < 32) return 'API_KEY and ADMIN_TOKEN need at least 32 characters';
  if (process.env.API_KEY === process.env.ADMIN_TOKEN) return 'API_KEY and ADMIN_TOKEN must differ';
  return null;
}
