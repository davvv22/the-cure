const $ = (s) => document.querySelector(s);
// Builds DOM with text nodes only, so API data can never become markup.
function h(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}
const rupiah = (n) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n);
const when = (s) => new Date(s).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
const badge = (s) => h('span', { className: `badge ${s}` }, s === 'PAID_SIMULATED' ? 'PAID (SIMULATED)' : s);
const csrf = () => /(?:^|; )dp_csrf=([^;]*)/.exec(document.cookie)?.[1] || '';

let toastTimer;
function toast(message) {
  const t = $('#toast');
  t.textContent = message; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 5000);
}

async function api(path, options = {}) {
  const headers = { ...options.headers };
  if (options.body) headers['Content-Type'] = 'application/json';
  if (options.method && options.method !== 'GET') headers['X-CSRF-Token'] = csrf();
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !options.login) showLogin();
    throw new Error(data.error?.message || `Request failed (${res.status})`);
  }
  return data;
}

function showLogin() { $('#shell').hidden = true; $('#login').hidden = false; if ($('#dialog').open) $('#dialog').close(); }
function showApp() { $('#login').hidden = true; $('#shell').hidden = false; route(); }

function modal(title, ...content) {
  const d = $('#dialog');
  d.replaceChildren(h('h2', {}, title), ...content, h('button', { className: 'ghost', type: 'button', onclick: () => d.close() }, 'Close'));
  if (!d.open) d.showModal();
}

function invoiceDetail(inv) {
  const rows = [['Number', inv.invoice_number], ['Reference', inv.external_reference], ['Amount', rupiah(inv.amount)],
    ['Customer', `${inv.customer_name} <${inv.customer_email}>`], ['Description', inv.description],
    ['Created', when(inv.created_at)], ['Expires', when(inv.expires_at)]];
  const list = h('dl', {}, rows.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]), h('dt', {}, 'Status'), h('dd', {}, badge(inv.status)));
  const action = inv.status === 'PENDING' && h('button', { type: 'button', onclick: () => confirmSimulate(inv) }, 'Simulate payment');
  modal('Invoice', list, action);
}

function confirmSimulate(inv) {
  const yes = h('button', { type: 'button' }, 'Yes, simulate');
  yes.onclick = async () => {
    yes.disabled = true;
    try {
      await api('/api/admin/simulate-paid', { method: 'POST', body: JSON.stringify({ invoice_id: inv.id }) });
      $('#dialog').close(); toast('Payment simulated. No real money moved.'); route();
    } catch (e) { yes.disabled = false; toast(e.message); }
  };
  modal('Confirm simulation', h('p', {}, `Mark ${inv.invoice_number} (${rupiah(inv.amount)}) as PAID_SIMULATED? This cannot be undone.`), yes);
}

function createForm() {
  const key = crypto.randomUUID(); // same key on resubmit of this form = no duplicate
  const field = (label, name, type = 'text', extra = {}) => h('label', {}, label, h('input', { name, type, required: true, ...extra }));
  const form = h('form', {},
    field('Amount (IDR)', 'amount', 'number', { min: 1, step: 1 }), field('External reference', 'external_reference', 'text', { maxLength: 100 }),
    field('Description', 'description', 'text', { maxLength: 500 }), field('Customer name', 'customer_name', 'text', { maxLength: 120 }),
    field('Customer email', 'customer_email', 'email'), h('button', {}, 'Create invoice'));
  form.onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(form));
    body.amount = Number(body.amount);
    try {
      const { data } = await api('/api/invoices', { method: 'POST', body: JSON.stringify(body), headers: { 'Idempotency-Key': key } });
      invoiceDetail(data); route();
    } catch (err) { toast(err.message); }
  };
  modal('New sandbox invoice', form);
}

function listView(kind, view) {
  const state = { page: 1, search: '', status: '' };
  const body = h('div');
  const statuses = kind === 'invoices' ? ['PENDING', 'EXPIRED', 'FAILED', 'PAID', 'PAID_SIMULATED'] : ['FAILED', 'PAID', 'PAID_SIMULATED'];
  let timer, seq = 0;
  async function load() {
    const mine = ++seq;
    body.replaceChildren(h('p', { className: 'muted' }, 'Loading…'));
    const q = new URLSearchParams({ page: state.page, page_size: 10 });
    if (state.search) q.set('search', state.search);
    if (state.status) q.set('status', state.status);
    try {
      const res = await api(`/api/${kind}?${q}`);
      if (mine !== seq) return;
      const pages = Math.max(1, Math.ceil(res.total / res.page_size));
      const cols = kind === 'invoices'
        ? [['Invoice', (r) => r.invoice_number], ['Customer', (r) => r.customer_name], ['Amount', (r) => rupiah(r.amount)], ['Status', (r) => badge(r.status)], ['Created', (r) => when(r.created_at)],
          ['', (r) => h('button', { className: 'ghost', type: 'button', onclick: () => api(`/api/invoices/${r.id}`).then((x) => invoiceDetail(x.data)).catch((e) => toast(e.message)) }, 'View')]]
        : [['Reference', (r) => r.external_reference], ['Payment ref', (r) => r.payment_reference], ['Amount', (r) => rupiah(r.amount)], ['Status', (r) => badge(r.status)], ['Created', (r) => when(r.created_at)]];
      const table = res.data.length
        ? h('div', { className: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, cols.map(([c]) => h('th', {}, c)))),
          h('tbody', {}, res.data.map((r) => h('tr', {}, cols.map(([, f]) => h('td', {}, f(r))))))))
        : h('p', { className: 'empty' }, `No ${kind} found.`);
      const nav = h('div', { className: 'pager' },
        h('button', { className: 'ghost', disabled: state.page <= 1, onclick: () => { state.page--; load(); } }, 'Previous'),
        h('span', { className: 'muted' }, `Page ${state.page} of ${pages} · ${res.total} total`),
        h('button', { className: 'ghost', disabled: state.page >= pages, onclick: () => { state.page++; load(); } }, 'Next'));
      body.replaceChildren(table, nav);
    } catch (e) { if (mine === seq) { body.replaceChildren(h('p', { className: 'empty' }, 'Could not load data.')); toast(e.message); } }
  }
  const search = h('input', { type: 'search', placeholder: 'Search…', ariaLabel: 'Search', maxLength: 100, oninput: (e) => { clearTimeout(timer); timer = setTimeout(() => { state.search = e.target.value.trim(); state.page = 1; load(); }, 300); } });
  const filter = h('select', { ariaLabel: 'Status', onchange: (e) => { state.status = e.target.value; state.page = 1; load(); } },
    h('option', { value: '' }, 'All statuses'), statuses.map((s) => h('option', { value: s }, s)));
  view.replaceChildren(h('header', {}, h('h1', {}, kind === 'invoices' ? 'Invoices' : 'Transactions'),
    kind === 'invoices' && h('button', { onclick: createForm }, 'New invoice')), h('div', { className: 'filters' }, search, filter), body);
  load();
}

async function route() {
  const view = $('#view');
  const page = location.hash.slice(1) || 'overview';
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === `#${page}`));
  if (page === 'invoices' || page === 'transactions') return listView(page, view);
  view.replaceChildren(h('p', { className: 'muted' }, 'Loading…'));
  try {
    const o = await api('/api/admin/overview');
    if ((location.hash.slice(1) || 'overview') !== page) return;
    if (page === 'api') {
      view.replaceChildren(h('h1', {}, 'API Settings'), h('section', { className: 'card' },
        h('p', {}, 'API key prefix: ', h('code', {}, o.api_key_prefix)),
        h('p', { className: 'muted' }, 'The full key is never sent to the browser. Copy it from your Vercel environment variables.'),
        h('p', {}, `Key rotation window: ${o.rotation_active ? 'active (previous key still accepted)' : 'off'}`),
        h('button', { onclick: () => navigator.clipboard.writeText('Authorization: Bearer $DAVVV_API_KEY').then(() => toast('Header template copied'), () => toast('Copy failed')) }, 'Copy header template')));
    } else if (page === 'admin') {
      view.replaceChildren(h('h1', {}, 'Admin Settings'), h('section', { className: 'card' },
        h('p', {}, `Signed in as ${o.admin}`),
        h('p', { className: 'muted' }, 'Admins are managed in the admin_users table in Supabase.'),
        h('button', { onclick: () => api('/api/admin/session', { method: 'DELETE' }).then(showLogin, (e) => toast(e.message)) }, 'Sign out')));
    } else {
      const stat = (label, value) => h('div', { className: 'card stat' }, h('span', { className: 'muted' }, label), h('b', {}, String(value)));
      view.replaceChildren(h('h1', {}, 'Overview'),
        h('p', { className: 'muted' }, `API: connected · Database: ${o.database} · Environment: ${o.environment}`),
        h('div', { className: 'grid' }, stat('Total transactions', o.total_transactions), stat('Total invoices', o.total_invoices),
          stat('Pending invoices', o.pending_invoices), stat('Simulated payments', o.simulated_payments)),
        h('section', { className: 'card' }, h('h2', {}, 'Recent activity'),
          o.recent_activity.length ? h('ul', {}, o.recent_activity.map((a) => h('li', {}, a.description, h('small', { className: 'muted' }, ` · ${when(a.created_at)}`))))
            : h('p', { className: 'empty' }, 'No activity yet.')));
    }
  } catch (e) { view.replaceChildren(h('p', { className: 'empty' }, 'Could not load data.')); toast(e.message); }
}

$('#login-form').onsubmit = async (e) => {
  e.preventDefault();
  const form = e.target;
  try {
    await api('/api/admin/session', { method: 'POST', login: true, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
    form.reset(); showApp();
  } catch (err) { toast(err.message); }
};
addEventListener('hashchange', () => { if (!$('#shell').hidden) route(); });
api('/api/admin/session').then(showApp, showLogin);
