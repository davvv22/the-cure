# Test report, 14 Dec 2026
Environment: Node 22, PostgreSQL 16. Real handlers and real schema.sql; Supabase REST and Auth were **local stand-ins**. Nothing was run against real Supabase or Vercel.

- `npm test`: 14 passed, 0 failed.
- `npm run check`: syntax ok, no secret references in `public/`.
- Chromium, 1280px and 390px, with the vercel.json headers: login, create, simulate, transaction list, overview; no script or CSP errors; no page-level horizontal overflow (one overflow on mobile docs was found and fixed).

| # | Acceptance criterion | Result | Evidence |
|---|---|---|---|
| 1 | Dashboard loads | Passed locally | browser run |
| 2 | Admin authentication | Passed with Auth stand-in; real Supabase Auth NOT run | session test |
| 3 | Unauthorized blocked | Passed locally | auth, session, database role tests |
| 4 | API key auth | Passed locally | key separation test |
| 5 | Supabase reads/writes | NOT RUN against Supabase (PostgreSQL only) | |
| 6 | Create and retrieve | Passed locally | create test |
| 7 | Transaction history | Passed locally | pagination/filter test |
| 8 | Idempotency | Passed locally | 6 concurrent retries, 1 invoice |
| 9 | Simulation only in sandbox | Passed locally | 8 concurrent, 1 success; expired refused |
| 10 | Production protected | Passed locally | non-sandbox/missing env test |
| 11 | No secrets in frontend | Passed (pattern scan) | npm run check |
| 12 | Vercel build | NOT RUN | |
| 13 | Results are from execution | Yes | above |

Not applicable yet (no provider exists): invalid webhook signatures, out-of-order events, webhook replay. Only event-id uniqueness was tested.
