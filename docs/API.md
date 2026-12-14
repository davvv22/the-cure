# Davvv Pay API (sandbox)

No real payments are processed. Base URL: your Vercel deployment.

## Authentication
| Caller | How |
|---|---|
| API client | `Authorization: Bearer $DAVVV_API_KEY` |
| Admin script | `Authorization: Bearer $ADMIN_TOKEN` |
| Dashboard | Supabase Auth, HttpOnly session cookie, `X-CSRF-Token` on writes |

Headers: `Content-Type: application/json` on POST; optional `Idempotency-Key` (8-100 characters, kept 24 hours) on invoice creation. Every authenticated-API response carries `X-Request-Id`.

```
export BASE=https://your-app.vercel.app
export DAVVV_API_KEY=...   ADMIN_TOKEN=...
```

## GET /api/health
Public.
```
curl $BASE/api/health
{"status":"ok","environment":"sandbox","database":"connected","version":"1.0.0"}
```

## POST /api/invoices
API key or admin. `amount` is an integer in IDR (1 to 1000000000). `expires_in_minutes` is optional (default 1440, max 10080).
```
curl -X POST $BASE/api/invoices \
  -H "Authorization: Bearer $DAVVV_API_KEY" -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-1001-try1" \
  -d '{"amount":50000,"description":"Sample order","external_reference":"ORDER-1001","customer_name":"Sample Buyer","customer_email":"buyer@example.com"}'

201 {"data":{"id":"<uuid>","invoice_number":"DVP-20261214-XXXXXXXXXX","status":"PENDING","amount":50000,"currency":"IDR","expires_at":"..."}}
```
A retry with the same key and payload returns 200, the original response and `Idempotent-Replayed: true`.

## GET /api/invoices
Admin only. Query: `page`, `page_size` (max 100), `status`, `from`, `to`, `search`.
```
curl "$BASE/api/invoices?status=PENDING" -H "Authorization: Bearer $ADMIN_TOKEN"
{"data":[...],"page":1,"page_size":20,"total":1}
```

## GET /api/invoices/:id
API key or admin.
```
curl $BASE/api/invoices/<uuid> -H "Authorization: Bearer $DAVVV_API_KEY"
{"data":{"id":"<uuid>","status":"PENDING"}}
```

## GET /api/transactions
API key or admin. Query: `page`, `page_size`, `status`, `from`, `to`, `search`.
```
curl "$BASE/api/transactions?page=1&from=2026-12-01&to=2026-12-31" -H "Authorization: Bearer $DAVVV_API_KEY"
{"data":[...],"page":1,"page_size":20,"total":0}
```

## GET /api/admin/overview
Admin only.
```
curl $BASE/api/admin/overview -H "Authorization: Bearer $ADMIN_TOKEN"
{"total_transactions":0,"total_invoices":0,"pending_invoices":0,"simulated_payments":0,"recent_activity":[],"environment":"sandbox"}
```

## POST /api/admin/simulate-paid
Admin only, sandbox only. Moves a PENDING, unexpired invoice to `PAID_SIMULATED`, records a transaction and an activity log. Triggers no fulfilment.
```
curl -X POST $BASE/api/admin/simulate-paid -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" -d '{"invoice_id":"<uuid>"}'
{"simulated":true,"data":{"invoice":{...},"transaction":{...}}}
```

## /api/admin/session
Used by the dashboard. POST signs in, GET checks the session, DELETE signs out.
```
curl -i -c jar -X POST $BASE/api/admin/session -H "Content-Type: application/json" -d '{"email":"you@example.com","password":"..."}'
curl -b jar $BASE/api/admin/session
curl -b jar -X DELETE $BASE/api/admin/session -H "Origin: $BASE" -H "X-CSRF-Token: <value of dp_csrf cookie>"
```

## Invoice statuses
| Status | Meaning |
|---|---|
| PENDING | Waiting; the only status that can change |
| EXPIRED | Past expires_at (checked server-side on read and on simulation) |
| FAILED | Reserved for a future provider |
| PAID | Reserved: only after verified official provider confirmation |
| PAID_SIMULATED | Sandbox simulation, not money |

## Errors
Shape: `{"error":{"code":"...","message":"...","request_id":"..."}}`

| HTTP | Codes |
|---|---|
| 400 | VALIDATION_ERROR |
| 401 | UNAUTHORIZED |
| 403 | CSRF_FAILED, ORIGIN_NOT_ALLOWED |
| 404 | NOT_FOUND |
| 405 | METHOD_NOT_ALLOWED |
| 409 | DUPLICATE_REFERENCE, IDEMPOTENCY_KEY_REUSED, INVALID_STATE, INVOICE_EXPIRED |
| 413 | PAYLOAD_TOO_LARGE |
| 415 | UNSUPPORTED_MEDIA_TYPE |
| 429 | RATE_LIMITED |
| 503 | ENVIRONMENT_INVALID, DATABASE_UNAVAILABLE |

## Rate limits
Per IP and endpoint, per minute, stored in Postgres: login 5; create invoice and simulate 30; reads 120. Health is not limited.

## Configuration
See `.env.example` and the README.
