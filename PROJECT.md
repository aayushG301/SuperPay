# SuperPay — Project Documentation

Simulated digital payment platform. Users pay each other and merchants; merchants
get API keys for their websites. All money is fake — no real bank, card, or UPI.

- **Part 1 — Design** — product/system spec.
- **Part 2 — Decisions** — rationale for discretionary choices.
- **Part 3 — Deployment** — shipping it against a managed Postgres.

---

<a id="part-1-design"></a>

# Part 1 — Design (v0.3)

## 1. Guarantees (must never break)

1. Money is never created or destroyed: every credit has a matching debit.
2. Retries / double-clicks never charge twice.
3. Balances never go below zero, even under concurrent requests.
4. Daily send limits are never exceeded, even under concurrency.
5. Every action leaves a permanent, uneditable record.
6. Owners are notified of every credit and debit.
7. Merchants are told reliably when paid.
8. Wrong/fraudulent payments can be disputed and reversed, with admin approval.

**Invariants**

1. Sum of all balances is always 0 (the System account goes negative to mint money).
2. Every SUCCESSFUL transfer has debits == credits.
3. No user/merchant balance < 0.
4. One idempotency key never makes two transfers.
5. No account exceeds its daily limit in one IST day (refunds and top-ups excluded).
6. Ledger and audit rows are never updated or deleted.
7. A transfer is reversed at most once, and only if SUCCESSFUL.

## 2. Money rules

- INR only; **BIGINT whole rupees** (no floats, no paise). Minimum 1; zero/negative rejected.
- Max single top-up ₹1,00,00,000 (`MAX_TOPUP_AMOUNT`).
- Timestamps stored UTC, shown IST. A "day" for limits = midnight→midnight IST (UTC+05:30).

## 3. Accounts, permissions, limits

| Account | Purpose |
|---|---|
| User | Everyday payments |
| Merchant | Business money movement + API keys for their site |
| System | Source of fake money (top-ups, admin-only); may go negative |

**User:** pay/transfer within limit; view own balance + history; report a debit as a dispute.
**Merchant:** transfer; view balance/history; manage API keys + webhooks; request payment logs (admin); request a refund on a received payment (admin approves).
**Admin:** approve/reject reversal requests (disputes + merchant refunds); view audit logs + any balance; approve/reject log requests; top-ups from System (mint); block/unblock accounts; flag + review payments.

- Admins can **never** edit/delete ledger or audit rows.
- Merchants can request refunds but **never** approve them.

| Account | Daily send limit (IST day) |
|---|---|
| User | ₹1,00,000 |
| Merchant | ₹1,00,00,000 |
| System | None |

- Receiving is never limited. Refunds don't count. Amount counts on entering PENDING, released on FAIL.

## 4. Transfers

**Allowed:** user→user, user→merchant, merchant→user, merchant→merchant, system→user, system→merchant.
**Not allowed:** self-transfer; anything *to* System.

| Type | Meaning |
|---|---|
| TOP_UP | From System, admin-created |
| MERCHANT_PAYMENT | Destination is a merchant |
| P2P | User/merchant → a user |
| REFUND | Reversal of an earlier SUCCESSFUL transfer (only via an approved reversal request) |

**States**

| State | Meaning |
|---|---|
| CREATED | Recorded; no money moved |
| PENDING | Checks run (balance, types, limit, blocked) |
| SUCCESSFUL | Entries written, balances updated, audit/history recorded |
| FAILED | Stopped with `failure_reason`; no money moved |

**Transitions:** `CREATED→PENDING→SUCCESSFUL`, `CREATED→PENDING→FAILED`, `CREATED→FAILED` (e.g. blocked sender).

- Malformed input → error, no transfer. Business failure → transfer created, ends FAILED.
- SUCCESSFUL/FAILED are final; a failed payment is never retried (user starts a new one with a new key).
- Only SUCCESSFUL writes ledger entries; entries are written in the **same transaction** as the move to SUCCESSFUL (a crash can't half-pay).
- Sweeper marks PENDING > 2 min as FAILED with reason `TIMEOUT` (safe: no money moved).
- Every status change is appended to `transfer_events`.
- **A reversal is a new REFUND transfer** with `reverses_transfer_id`; the original is never edited. The dashboard derives "Reversed" from a successful linked refund.

## 5. Core rules and how they're enforced

- **No negative balance:** in one transaction — lock both account rows `FOR UPDATE` in fixed order (lowest id first, avoids deadlock) → check status/balance/limit → write both entries, update balances + `daily_usage`, insert audit + outbox → commit. Concurrent requests on the same account take turns; no queue. DB `CHECK (balance >= 0)` backs it.
- **No double charge:** every request carries an `Idempotency-Key`. Same key + same request → return the stored result (any time later). Same key + different amount/recipient → reject as misuse. Keys are unique per sender, kept 24 h; different keys = different payments.
- **No money from thin air:** each transfer writes exactly two balanced entries in one transaction; DB verifies debits == credits; the nightly reconciliation re-checks.
- **Daily limits:** `daily_usage` row per account per IST day holds `total_sent`, updated in the same locked transaction. Limits live in `accounts.daily_send_limit` (`NULL` = unlimited), not code. Error `DAILY_LIMIT_EXCEEDED` includes the remaining amount.
- **Balance storage:** stored column on `accounts`, updated in the same transaction as the entries, verified nightly against the ledger sum.
- **Blocked accounts:** can't log in or send, **can still receive** (funds wait), and approved refunds can still be collected from them.

## 6. Reversals (disputes + merchant refund requests)

Both sources use table `reversal_requests` and the same admin approval.

| Source | Who starts | Which payments |
|---|---|---|
| DISPUTE | Debited owner ("Report this payment") | Their own debits |
| MERCHANT_REQUEST | A merchant | Payments it received |

**Rules (both):** only SUCCESSFUL transfers; only once, full amount; at most one non-FAILED REFUND per original (unique partial index); one open request per transfer; refunds don't count toward limits; disputes within 7 days, merchant requests no time limit.

**Flow:** 1) request opens as OPEN (`source`, `requested_by`, `reason`); 2) admin rejects (closes, requester notified) or approves (creates a REFUND); 3) enough balance → RESOLVED; 4) not enough → refund FAILS `INSUFFICIENT_FUNDS`, request → APPROVED_WAITING_FUNDS; 5) when that account receives money, a worker retries oldest-first with a new refund attempt until one succeeds → RESOLVED; 6) both parties notified at each step, every admin decision audited.

Notifications never affect payment success; no auto-reversal for silence.

## 7. Notifications vs webhooks

| | Notifications | Webhooks |
|---|---|---|
| Audience | Account owners (people) | A merchant's server |
| Content | "₹500 debited/credited" | Signed event (payment succeeded, etc.) |
| Delivery | In-app | HTTP POST to merchant URL |
| Reliability | Best effort, shown in app | Retried until acknowledged |

Both come from **outbox** rows written in the same transaction as the transfer (committed payment never loses events; rolled-back never sends any).

- **Notifications:** one per credit/debit to the owner; sender also notified of a FAILED payment; reversal updates (opened/approved/rejected/resolved) notify both parties; failures never change a payment.
- **Webhooks:** HMAC-SHA256 per-merchant secret with a timestamp (replay protection); retried with exponential backoff + jitter, up to 8 attempts; then dead-lettered on the merchant dashboard with manual replay. Merchants treat events as at-least-once and dedupe on event id.

## 8. Authentication and security

- Login id = **phone**, stored E.164 (`+919876543210`), unique.
- Login = **PIN**; every payment also needs a **transaction PIN**. PINs hashed (argon2/bcrypt).
- 5 wrong PINs → 15-minute lock (per phone), on top of IP rate limiting.
- **WebAuthn (passkeys)** in `webauthn_credentials`: mandatory for admins; optional for user/merchant; **compulsory for System** (every top-up needs a fresh biometric by the admin). Built after the core money flow; table may exist from the start.
- Merchant API keys: shown once, stored hashed, revocable, rate-limited per key.
- RBAC on every endpoint (users see only their own data); rate limiting per IP and per account (Redis token bucket).

## 9. Audit log and immutability

- `ledger_entries`, `audit_log`, `transfer_events` are **append-only**: the app role has no UPDATE/DELETE on them, enforced by triggers.
- `transfers.status` changes only along allowed transitions (trigger), each recorded in `transfer_events`.
- Audit records who/what/when: payments, logins, admin actions, top-ups, blocks/unblocks, reversal decisions, flags, log requests.
- Stretch goal: hash-chain each audit row so tampering is detectable.

## 10. Reconciliation job

Nightly (2 AM IST), read-only like a bank's day close. Verifies: (1) each balance == its ledger sum; (2) each transfer's debits == credits; (3) all balances sum to 0; (4) every SUCCESSFUL transfer has entries and no other transfer does; (5) `daily_usage` matches the day's ledger; (6) nothing stuck in PENDING; (7) no transfer has >1 non-FAILED refund; (8) no outbox events stuck undelivered.

Saves results in `reconciliation_runs` (with mismatch details) for admins. **Reports and alerts only — never auto-fixes.**

## 11. Flag system (Phase 2)

Rule-based, no ML; rules/thresholds in a table. **Rules:** amount > 80% of daily limit; >10 transfers/min from one account; new account (<24 h) sending a lot; one account paying many recipients fast; money A→B→A quickly; ≥5 failed payments in 10 min; amount > 5× the account's 30-day average.

**Flow:** Phase 1 logs a flag into the admin review queue (payments still go through); admins can also flag manually; Phase 2 (later) holds high-risk payments for approval.

## 12. Dashboards

All three views paginate + filter (date, type, status, amount, counterparty).

- **User:** balance; own history + statuses; daily limit used/remaining; notifications; report a debit.
- **Merchant:** balance + history; API keys + webhook settings; delivery logs + failed events + replay; request logs; request a refund.
- **Admin:** reversal queue (approve/reject); merchant log requests; any balance + history; audit viewer; top-ups (biometric); block/unblock; flagged queue; reconciliation reports.

---

<a id="part-2-decisions"></a>

# Part 2 — Decisions

Where the design or build prompt left discretion.

1. **Separate `superpay_owner` / `superpay_app` roles.** Migrations run as `superpay_owner`; api + worker connect only as `superpay_app` (`NOSUPERUSER NOCREATEDB NOCREATEROLE`, minimal grants, `statement_timeout 10s` / `lock_timeout 5s` / `idle_in_transaction_session_timeout 15s`); `DATABASE_OWNER_URL` never in runtime. *Why:* the table owner can drop triggers / `ALTER` / `TRUNCATE`, so excluding it stops even compromised app code from touching append-only tables (`ledger_entries`, `transfer_events`, `audit_log`, `audit_chain`) or bypassing column-update restrictions. *Alt: connect runtime as owner/superuser.*
2. **`users` and `accounts` separate.** Identity (`phone`, `pin_hash`, `transaction_pin_hash`, `role`, lockout fields) on `users`; balances/limits/block on `accounts` (partial unique index `one_account_per_user`); admins have no account. *Why:* identity ≠ balance; keeps System ownerless, admins balance-free, and allows multi-account users later. *Alt: one table.*
3. **Signed `amount` on `ledger_entries`.** One non-zero signed `bigint` (negative = debit), no direction column. *Why:* zero-sum invariants become `SUM(amount)=0` per transfer, enforced by a `DEFERRABLE INITIALLY DEFERRED` constraint trigger. *Alt: amount + `direction`.*
4. **Public UUIDs + internal `seq`.** `uuid DEFAULT gen_random_uuid()` PKs; append-only tables (`ledger_entries`, `transfer_events`, `audit_log`, `outbox_events`) also carry `seq bigint GENERATED ALWAYS AS IDENTITY`, never exposed. *Why:* UUIDs hide volume; `seq` gives total ordering within a microsecond (event timelines, outbox cursoring, audit chain). *Alt: sequential IDs / order by `created_at`.*
5. **`READ COMMITTED` + sorted `FOR UPDATE`.** `executeTransfer` uses `READ COMMITTED` with `... ORDER BY id FOR UPDATE`, retrying SQLSTATE `40P01`/`40001` up to 3× with jitter. *Why:* sorted locks serialize per-account transfers without deadlocks, and re-reads committed balances for predictable throughput under contention. *Alt: `SERIALIZABLE` everywhere.*
6. **Two-layer idempotency.** `transfers` has `UNIQUE (from_account_id, idempotency_key)` forever; `idempotency_keys` caches `{status, body}` 24 h. After cache cleanup a replay hits the unique constraint and reconstructs the response. *Why:* satisfies both "keys cleaned up after 24 h" and "a key never makes two transfers". *Alt: store responses forever / expire both.*
7. **Daily limits inside the locked transaction.** Checked + incremented via `daily_usage` upsert in the same transaction; on any failure the transfer goes FAILED without touching `daily_usage`. *Why:* usage rises only for successes and never leaks on failures/crashes, with no compensation races; the sweeper handles crashed CREATED/PENDING. *Alt: increment at PENDING then compensate.*
8. **Server-generated refund keys.** Refunds use `refund:{reversal_request_id}:{attempt_number}` under the original receiver's `account_id`, with partial unique index `one_live_refund_per_original`. *Why:* each retry after `INSUFFICIENT_FUNDS` needs a distinct record while blocking duplicate concurrent refunds. *Alt: client keys / fixed key.*
9. **`checkout_sessions` for merchant API keys.** 30-min TTL, unique `(merchant_id, reference)`, bridging server-to-server `POST /v1/checkout-sessions` and the hosted `/pay/[sessionId]` page. *Why:* the design has merchants use API keys while payers use PINs; this keeps payer credentials inside SuperPay and flips to `PAID` atomically inside `executeTransfer`. *Alt: merchants create transfers directly.*
10. **Async `audit_chain` worker.** Runs every 10 s for `audit_log` rows older than 30 s (`hash = sha256(prev_hash || canonical_json(row))` by `seq`). *Why:* synchronous chaining would globally lock the tail and serialize every payment; the 30 s lag exceeds the 10 s `statement_timeout`, so no earlier `seq` is uncommitted when chained. *Alt: insert trigger.*
11. **Shared PIN lockout counter.** Login + transaction PIN share `failed_pin_attempts`/`locked_until` (5 fails → 15-min lock) plus a Redis counter keyed by phone for unknown numbers. *Why:* stops probing both PINs independently (5 guesses, not 10) and blocks phone enumeration via lockout/timing. *Alt: separate counters.*
12. **Biometric scope.** When `biometric_required` is on (optional for user/merchant, mandatory for admin), WebAuthn is required at login (`PIN_BIOMETRIC`) and on transfer confirmation (challenge bound to the canonical request hash). *Why:* a passkey bound to `{type, to_account_id, amount, reference}` protects enrolled users against session hijacking on payments. *Alt: login-only WebAuthn.*
13. **Disputes limited to `P2P` + `MERCHANT_PAYMENT`.** Reversals (`DISPUTE` ≤7 days; `MERCHANT_REQUEST` no limit) allowed only on SUCCESSFUL P2P/MERCHANT_PAYMENT, never TOP_UP/REFUND. *Why:* TOP_UP is admin liquidity and reversing a REFUND would break "reversed at most once" and create circles. *Alt: allow all types.*

---

<a id="part-3-deployment"></a>

# Part 3 — Deployment

Stand up SuperPay against a **managed Postgres** with correct roles, secrets, migrations, and images.

> Invariant (see Decision 1): api + worker connect **only** as `superpay_app`; `superpay_owner` runs **migrations only**. Never set `DATABASE_OWNER_URL` on a running app.

| Component | Runs as | Notes |
| --- | --- | --- |
| Postgres | managed (Neon/Supabase/RDS/Railway/Render) | not in compose |
| Redis | managed, or bundled `redis` in [docker-compose.prod.yml](./docker-compose.prod.yml) | |
| api / worker / web | `ghcr.io/<owner>/<repo>-{api,worker,web}` | ports 4000 / none / 3000 |
| migrations | `superpay_owner`, CI job or `migrate` service | one-shot |

## 1. Provision Postgres

Create a `superpay` database, then — as the provider's admin, connected to it — create the roles **before** migrations (0002/0010 grants target `superpay_app`):

```sql
CREATE ROLE superpay_owner LOGIN PASSWORD '<owner-strong-password>'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
CREATE ROLE superpay_app   LOGIN PASSWORD '<app-strong-password>'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;

ALTER SCHEMA public OWNER TO superpay_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO superpay_owner;
GRANT USAGE ON SCHEMA public TO superpay_app;

ALTER ROLE superpay_app SET statement_timeout = '10s';
ALTER ROLE superpay_app SET lock_timeout = '5s';
ALTER ROLE superpay_app SET idle_in_transaction_session_timeout = '15s';
```

> Some providers forbid `ALTER DATABASE ... OWNER` / changing the `public` owner — if so, skip those lines; `superpay_owner` only needs `CREATE` on `public`.

Allow connections from your CI runners and app hosts; keep `?sslmode=require`.

## 2. Redis

Managed with a TLS URL (`rediss://...`), **or** the bundled `redis` service (`REDIS_URL=redis://redis:6379`).

## 3. Secrets

Generate on your machine, store in your provider's secret store:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"  # WEBHOOK_SECRET_ENC_KEY
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"     # API_KEY_PEPPER
```

- Changing `WEBHOOK_SECRET_ENC_KEY` makes stored webhook secrets unreadable; changing `API_KEY_PEPPER` invalidates issued API keys; DB passwords live inside the two DATABASE URLs.

## 4. Environment

Copy [.env.production.example](./.env.production.example), fill every `CHANGE_ME`, and set the same keys on your host and in GitHub (for CI).

| Variable | Used by | Notes |
| --- | --- | --- |
| `NODE_ENV` | all | `production` |
| `DATABASE_URL` | api, worker | app role, `?sslmode=require` |
| `DATABASE_OWNER_URL` | migrations only | **never** on api/worker |
| `REDIS_URL` | api, worker | |
| `API_PORT` | api | default 4000 |
| `WEB_ORIGIN` | api | CORS + origin check — must equal the browser URL |
| `API_PUBLIC_URL` | web | public API URL |
| `SESSION_COOKIE_NAME` | api | |
| `WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGIN` | api | must match the real domain |
| `WEBHOOK_SECRET_ENC_KEY` | api, worker | 32-byte base64 |
| `API_KEY_PEPPER` | api | ≥32 chars |
| `LOG_LEVEL` | api, worker | `info` |
| `DEV_SKIP_BIOMETRIC` | api, worker | **must be `false`** — boot fails otherwise |
| `API_INTERNAL_URL` | web build | baked at build; compose sets `http://api:4000` |

## 5. Migrations

Run as `superpay_owner`, as a **separate step before rolling out new images**:

- **CI (recommended):** the `migrate` job in [.github/workflows/deploy.yml](./.github/workflows/deploy.yml) runs after images push; needs the `DATABASE_OWNER_URL` secret scoped to a GitHub **environment** `production` (add reviewers to gate).
- **Compose:** `docker compose -f docker-compose.prod.yml run --rm migrate`
- **Local:** `DATABASE_OWNER_URL=... npm run db:migrate`

## 6. Build & deploy

- **CI:** pushing to `main` builds/pushes `-api`, `-worker`, `-web` to GHCR ([deploy.yml](./.github/workflows/deploy.yml)); point your host at them.
- **Compose:** `docker compose -f docker-compose.prod.yml build && docker compose -f docker-compose.prod.yml up -d`

Never run `npm run db:seed` in production (it also creates demo users/transfers). For one admin, seed once with `ADMIN_SEED_*` set, then remove them.

## 7. Verify

- `GET /health` → `{"status":"ok"}`
- `GET /ready` → `{"status":"ready","checks":{"postgres":"ok","redis":"ok"}}` (503 until both up; api healthcheck uses this)
- `GET /docs` → Swagger UI

## 8. Operations

- **Backups:** enable automated backups / PITR on the managed Postgres.
- **Rotation:** rotate both DB passwords and both secrets on schedule; app-role password without downtime, owner-role in a maintenance window (CI only).
- **Scaling:** api and web are stateless (scale horizontally); the worker is safe with multiple replicas (advisory locks).
- **Connections:** each api/worker pool opens up to 20 ([pool.ts](./apps/api/src/db/pool.ts)); with many replicas, front Postgres with a pooler (PgBouncer) or lower `max`.
