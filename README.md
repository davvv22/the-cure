# Davvv Pay (sandbox)
Invoice and payment-simulation platform by David Raihan. Vercel Functions + Supabase. **No real payments.**

## Setup
1. **Supabase**: create a project (region near your Vercel function region, e.g. Singapore). SQL Editor → paste all of `supabase/schema.sql` → Run.
2. **Admin**: Authentication → Users → Add user (auto-confirm). Turn off public sign-ups. Then run:
   `insert into admin_users (user_id) select id from auth.users where email = 'you@example.com';`
3. **Vercel**: import the GitHub repo, framework preset "Other". Add the variables from `.env.example` (Preview and Production separately; mark secrets sensitive). Set the function region to match the database (`sin1` for Singapore; default is `iad1`).
4. Deploy. Changing variables needs a new deployment.
5. **Verify**: `curl https://<app>/api/health` returns `"database":"connected"`; sign in; create an invoice; simulate it.

## Publishing the code
Unzip, or use the bundle to keep the commit history:
`git clone https://github.com/davvv22/the-cure && cd the-cure && git fetch ../davvv-pay.bundle davvv-pay-development backup/the-cure-before-davvv-pay:backup/the-cure-before-davvv-pay && git push origin backup/the-cure-before-davvv-pay FETCH_HEAD:refs/heads/davvv-pay-development`
Test the Preview deployment before merging into `main`.

## Local checks
`npm run check`, and `PGHOST_TEST=<socket dir> PGPORT_TEST=5432 npm test` (needs a local PostgreSQL superuser; drops and recreates database `davvv_test`). Results: `docs/TEST_REPORT.md`.

## Decisions
- Zero dependencies: Supabase is called over REST with `fetch`.
- Every database operation is a Postgres function, so writes are atomic and parameterised.
- Static files live in `public/`; docs are a static page instead of an `api/docs.js` function.
- The original The Cure app is kept unchanged in `legacy/the-cure/` and is not deployed.

## Troubleshooting
| Symptom | Fix |
|---|---|
| health: `environment: invalid` or 503 | `APP_ENV=sandbox`, all variables set, keys 32+ chars and different; redeploy |
| `database: unreachable` | Check URL and secret key; project not paused |
| `database: schema_missing` | Run `schema.sql` |
| Login fails | User confirmed and present in `admin_users` |

## Known limitations
- One merchant, one environment API key (rotate with `API_KEY_PREVIOUS`). Hashed multi-key management is design only: key_id, prefix, sha256 hash, created_at, last_used_at, revoked_at, scopes.
- Admin session lasts up to 1 hour, no refresh. Sign-out clears cookies; the Supabase token itself lapses at expiry.
- No provider, no webhooks, no PAID status in practice. See `lib/providers/adapter.js`.
- Expiry is applied on read/simulate; no cron.
- Rate-limit and idempotency rows are not purged automatically.
- Vercel Hobby is for non-commercial use; a real payment business needs a paid plan.
