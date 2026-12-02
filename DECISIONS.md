# Architectural & Behavioral Decisions (`DECISIONS.md`)

This file records design decisions where `DESIGN.md` or the build prompt allowed discretion or required explicit documentation.

---

## 1. Separate `superpay_owner` and `superpay_app` PostgreSQL roles
- **Decision:** Schema migrations run as `superpay_owner`; API and worker runtimes connect exclusively as `superpay_app` (`NOSUPERUSER NOCREATEDB NOCREATEROLE`), with minimal table/column grants and role-level timeouts (`statement_timeout = 10s`, `lock_timeout = 5s`, `idle_in_transaction_session_timeout = 15s`).
- **Alternatives:** Connecting runtime as the table owner or superuser.
- **Reason:** The table owner in PostgreSQL can disable triggers or run `ALTER TABLE`/`TRUNCATE`. Keeping `DATABASE_OWNER_URL` completely absent from API and worker runtimes guarantees that even compromised app code cannot mutate append-only tables (`ledger_entries`, `transfer_events`, `audit_log`, `audit_chain`) or bypass column-level update restrictions.

## 2. `users` and `accounts` as separate tables
- **Decision:** Authentication identity (`phone`, `pin_hash`, `transaction_pin_hash`, `role`, `failed_pin_attempts`, `locked_until`, `biometric_required`) lives on `users`, while financial balances, limits, and block status live on `accounts` (with a partial unique index `one_account_per_user` for now). Admins own no account.
- **Alternatives:** Merging user credentials and balance into one table.
- **Reason:** A login identity is not a balance. Separating them keeps the `SYSTEM` account ownerless, keeps `ADMIN` users balance-free, and allows one user to hold multiple accounts in the future without migrating identity records.

## 3. Signed `amount` on `ledger_entries`
- **Decision:** `ledger_entries.amount` is a single non-zero signed `bigint` (negative = debit, positive = credit) without a separate direction column.
- **Alternatives:** Positive `amount` paired with a `direction ('DEBIT'|'CREDIT')` column.
- **Reason:** Double-entry zero-sum invariants reduce directly to `SUM(amount) = 0` per transfer and `SUM(amount)` for balance reconciliation, enforced in a `DEFERRABLE INITIALLY DEFERRED` constraint trigger.

## 4. Public UUIDs plus internal `seq` identity columns
- **Decision:** Primary keys use `uuid DEFAULT gen_random_uuid()`, while strictly ordered append-only tables (`ledger_entries`, `transfer_events`, `audit_log`, `outbox_events`) also carry `seq bigint GENERATED ALWAYS AS IDENTITY`, never exposed in public API responses.
- **Alternatives:** Exposing sequential integers as IDs, or ordering solely by `created_at`.
- **Reason:** Random UUIDs avoid leaking account/transaction volume, while `seq` provides total deterministic ordering within the same microsecond (needed for transfer event timelines, outbox cursoring, and the audit hash chain).

## 5. `READ COMMITTED` + explicit sorted `FOR UPDATE` locks
- **Decision:** `executeTransfer` runs under `READ COMMITTED` with explicit `SELECT ... FROM accounts WHERE id IN ($from, $to) ORDER BY id FOR UPDATE`, retrying SQLSTATE `40P01` and `40001` up to 3 times with jitter.
- **Alternatives:** `SERIALIZABLE` isolation for all transactions.
- **Reason:** Sorted row locks serialize competing transfers on the same account without deadlock cycles, and `READ COMMITTED` re-reads committed balances after acquiring the lock—delivering predictable throughput under high contention on hot accounts.

## 6. Two-layer idempotency (`transfers` unique constraint + `idempotency_keys` 24h cache)
- **Decision:** `transfers` permanently enforces `UNIQUE (from_account_id, idempotency_key)`, while `idempotency_keys` caches `{response_status, response_body}` for 24 hours. When a cached row expires and is cleaned up, any late replay hits the `transfers` unique constraint and reconstructs the response from the transfer row.
- **Alternatives:** Storing full HTTP responses forever, or expiring keys in both tables.
- **Reason:** Satisfies both "keys are cleaned up after 24 hours" and "same idempotency key never produces two transfers, however much time has passed."

## 7. Daily limit accounting (`PENDING` vs `FAILED` inside one locked transaction)
- **Decision:** Daily sending limits are checked and incremented atomically via `daily_usage` upsert inside the same locked execution transaction (`executeTransfer`). On any failure path, the transaction updates the transfer to `FAILED` without altering `daily_usage` (rolling back any uncommitted usage increment).
- **Alternatives:** Committing an increment in a separate transaction at `PENDING` and compensating on `FAILED`.
- **Reason:** The externally observable committed outcome is identical (usage rises only for succeeded transfers and never leaks on failures/crashes), while eliminating compensation race conditions; the sweeper handles crashed `CREATED`/`PENDING` transfers.

## 8. Server-generated idempotency keys for refunds
- **Decision:** Refund transfers created when approving or retrying a `reversal_request` use `refund:{reversal_request_id}:{attempt_number}` under the original receiver's `account_id`, paired with the partial unique index `one_live_refund_per_original`.
- **Alternatives:** Client-supplied idempotency keys or fixed key per reversal request.
- **Reason:** Each retry attempt after `INSUFFICIENT_FUNDS` needs a distinct transfer record while preventing duplicate concurrent refund attempts.

## 9. `checkout_sessions` addition for merchant API keys
- **Decision:** Added `checkout_sessions` (30-minute TTL, unique `(merchant_id, reference)`) to bridge merchant server-to-server `POST /v1/checkout-sessions` calls with SuperPay's hosted checkout page `/pay/[sessionId]`.
- **Alternatives:** Having merchants initiate transfers directly via API keys.
- **Reason:** `DESIGN.md` states merchants use API keys to connect their websites while payers authenticate with SuperPay PINs; `checkout_sessions` keeps payer credentials inside SuperPay and transitions to `PAID` atomically inside `executeTransfer`.

## 10. Asynchronous `audit_chain` worker
- **Decision:** `audit_chain` is populated by a background worker every 10 seconds for `audit_log` rows older than 30 seconds (`hash = sha256(prev_hash || canonical_json(row))` ordered by `seq`).
- **Alternatives:** Computing the hash chain synchronously inside an `audit_log` insert trigger.
- **Reason:** Synchronous chaining would take a global lock on the tail row and serialize every payment across the entire platform. The 30-second lag exceeds the 10-second `statement_timeout`, ensuring no earlier `seq` can remain uncommitted when a row is chained.

## 11. Shared PIN lockout counter
- **Decision:** Login PIN and transaction PIN share `failed_pin_attempts` and `locked_until` on `users` (5 failures -> 15-minute lock), with an additional Redis counter keyed by phone for unknown phone numbers.
- **Alternatives:** Separate counters for login and transaction PINs.
- **Reason:** Prevents attackers from probing both PINs independently (10 total guesses instead of 5) and prevents phone enumeration via timing/lockout differences.

## 12. Biometric scope for regular users and merchants
- **Decision:** When a user or merchant enables `biometric_required` (optional; mandatory for `ADMIN`), WebAuthn assertion is required both at login (`PIN_BIOMETRIC` session) and when confirming a transfer (`POST /transfers` challenge bound to the canonical request hash).
- **Alternatives:** Login-only WebAuthn for non-admins.
- **Reason:** Requiring a passkey assertion bound to `{type, to_account_id, amount, reference}` protects enrolled users against session hijacking on payments, matching the security model used for admin top-ups.

## 13. Dispute eligibility limited to `P2P` and `MERCHANT_PAYMENT`
- **Decision:** Reversal requests (`DISPUTE` within 7 days; `MERCHANT_REQUEST` with no time limit) are allowed only on `SUCCESSFUL` `P2P` and `MERCHANT_PAYMENT` transfers, never on `TOP_UP` or `REFUND`.
- **Alternatives:** Allowing disputes on `REFUND` or `TOP_UP` transfers.
- **Reason:** `TOP_UP` is system-issued liquidity managed by admins, and reversing a `REFUND` would violate the "reversed at most once" invariant and create circular reversal chains.

