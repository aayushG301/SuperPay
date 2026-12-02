# SuperPay — Design Document (v0.3)

SuperPay is a simulated digital payment platform. Users pay each other and merchants. Merchants get API keys to connect their websites. All money is fake and no real bank, card or UPI is involved.

---

## 1. Problems this system solves

1. No money is created or destroyed. A credit never happens without its matching debit.
2. Clicking pay twice, or a network retry, never charges twice.
3. Simultaneous requests can never push a balance below zero.
4. Daily sending limits can never be exceeded, even by simultaneous requests.
5. Every action leaves a permanent, uneditable record.
6. Owners are notified of every credit and debit.
7. Merchants are told reliably when they have been paid.
8. Wrong or fraudulent payments can be disputed and reversed, with admin approval.

## 2. Master invariants (must never break)

1. The sum of all account balances is always zero. The system account goes negative to create money, so the total in circulation equals the negative of the system balance.
2. For every SUCCESSFUL transfer, total debits equal total credits.
3. No user or merchant balance is ever below zero.
4. One idempotency key never produces two transfers.
5. An account never sends more than its daily limit in one IST day (refunds and top-ups excluded).
6. Ledger entries and audit log rows are never updated or deleted.
7. A transfer can be reversed at most once, and only if it is SUCCESSFUL.

## 3. Money rules

- Currency: INR only.
- Amounts are stored as **BIGINT in whole rupees**. No floats, no paise.
- Minimum amount is 1. Zero and negative amounts are rejected.
- Maximum single top-up: ₹1,00,00,000 (10,000,000), kept as a constant (`MAX_TOPUP_AMOUNT`).
- All timestamps are stored in UTC and displayed in IST.
- A "day" for limits runs midnight to midnight IST (UTC+05:30).

## 4. Account types and permissions

| Account | Purpose |
|---|---|
| User | Everyday payments: bills, food, transfers to people |
| Merchant | Businesses receiving and sending money, with API keys for their sites |
| System | Source of fake money (top-ups). Used by admins. Allowed to go negative |

### Permissions

**User**
- Make payments and transfers within the daily limit
- Check their own balance and payment history
- Report a debit as a dispute

**Merchant**
- Make transfers, check balance and history
- Manage API keys and webhook settings
- Request their payment logs from an admin
- Request a refund for a payment they received (needs admin approval)

**Admin**
- Approve or reject reversal requests (customer disputes and merchant refund requests)
- View audit logs and any account's balance
- Approve or reject merchant log requests
- Create fake-money top-ups from the system account
- Block and unblock any account
- Flag payments and review flagged payments

Admins can never edit or delete ledger entries or audit logs. Merchants can request refunds but can never approve them.

### Daily sending limits

| Account | Limit per IST day |
|---|---|
| User | ₹1,00,000 |
| Merchant | ₹1,00,00,000 |
| System | None |

- Receiving is never limited, for anyone.
- Refunds do not count toward the limit.
- The amount is counted when a transfer enters PENDING and released if it FAILS.

## 5. Allowed transfers and transfer types

**Allowed:** user→user, user→merchant, merchant→user, merchant→merchant, system→user, system→merchant.
**Not allowed:** self-transfer, anything *to* the system account.

| Type | Meaning |
|---|---|
| TOP_UP | From the system account, created by an admin |
| MERCHANT_PAYMENT | Destination is a merchant |
| P2P | From a user or merchant to a user |
| REFUND | A reversal of an earlier SUCCESSFUL transfer |

Refunds only come from an approved reversal request (section 8). Merchants cannot send refunds on their own.

## 6. Transfer lifecycle

### Validation vs failure

- **Malformed input** (negative amount, missing field, unknown account): return an error. No transfer is created.
- **Business failure** (insufficient funds, daily limit, sender blocked): a transfer is created and ends in FAILED with a `failure_reason`.

### States

| State | Meaning |
|---|---|
| CREATED | Request accepted and recorded. No money has moved |
| PENDING | Checks run here: balance, account types, limit, blocked status |
| SUCCESSFUL | Ledger entries written, balances updated, audit and history recorded |
| FAILED | Stopped with a `failure_reason`. No money moved |

### Allowed transitions

```
CREATED -> PENDING -> SUCCESSFUL
CREATED -> PENDING -> FAILED
CREATED -> FAILED          (e.g. sender blocked, found immediately)
```

- SUCCESSFUL and FAILED are final.
- A failed payment is never retried. The user starts a new payment with a new idempotency key.
- Only SUCCESSFUL writes ledger entries. CREATED, PENDING and FAILED never touch balances.
- Ledger entries are written in the same database transaction as the move to SUCCESSFUL, so a crash can never leave half a payment.
-  A sweeper job marks transfers stuck in PENDING for more than 2 minutes as FAILED with reason TIMEOUT. This is safe because a stuck transfer never moved money.
- Every status change is recorded in `transfer_events` (append-only).

### Reversals are new transfers

There is no REVERSED state on the original. A reversal is a **new transfer** of type REFUND with `reverses_transfer_id` pointing at the original. It goes CREATED → PENDING → SUCCESSFUL or FAILED like any other. The original is never edited. The dashboard shows "Reversed" by checking for a successful refund linked to it.

## 7. Core rules and how they are enforced

### 7.1 No negative balance under simultaneous requests

Inside one database transaction:
1. Lock both account rows (`SELECT ... FOR UPDATE`), always in the same order (lowest account id first) so two transfers can never deadlock.
2. Check status, balance and daily limit.
3. Write both ledger entries, update balances and `daily_usage`, insert audit rows and outbox events.
4. Commit.

Simultaneous requests on the same account take turns. A request that cannot be afforded fails alone and nothing else is affected. No queue is used for payments.

The database also enforces `CHECK (balance >= 0)` for user and merchant accounts, so even a code bug cannot create a negative balance.

### 7.2 No double charge (idempotency)

- Every payment request carries an `Idempotency-Key`: a unique ID generated by the client for that one payment attempt.
- Same key and same request: return the stored result, however much time has passed.
- Same key but a different amount or recipient: reject as misuse.
- Keys are unique per sender account (database unique constraint).
-  Keys are kept for 24 hours.
- Two different keys are two different payments, even for the same amount and recipient.

### 7.3 No money from thin air

- Every transfer writes exactly two balanced ledger entries (one debit, one credit) in one transaction.
- The database checks that each transfer's debits equal its credits.
- The nightly reconciliation job double-checks this.

### 7.4 Daily limits

- A `daily_usage` row per account per IST day holds `total_sent`.
- It is updated in the same locked transaction as the transfer, so simultaneous requests cannot slip past the limit.
- Limits live in a column on the account (`daily_send_limit`, `NULL` = unlimited), not in code.
- Error code: `DAILY_LIMIT_EXCEEDED`, including the remaining amount.

### 7.5 Balance storage

 Balance is a stored column on `accounts`, updated in the same transaction as the ledger entries and verified every night against the sum of ledger entries.

### 7.6 Blocked accounts

- A blocked account cannot log in or send money.
- A blocked account **can still receive** money. It waits there until the account is unblocked.
-  Approved refunds can still be collected from a blocked account, since a refund is an admin-approved action.

## 8. Reversals: disputes and merchant refund requests

There are two ways to start a reversal. Both use the same table, `reversal_requests`, the same admin approval and the same rules.

| Source | Who starts it | Which payments |
|---|---|---|
| DISPUTE | The debited account owner ("Report this payment") | Their own debits |
| MERCHANT_REQUEST | A merchant | Payments the merchant received |

### Rules (both sources)

- Only SUCCESSFUL transfers can be reversed.
- Only once, and only the full amount.
- Enforced by a unique partial index: at most one non-FAILED REFUND per original transfer.
- One open request per transfer.
- Refunds do not count toward daily limits.
-  Customer disputes must be raised within 7 days of the payment. Merchant refund requests have no time limit.

### Flow

1. A request is created with status OPEN, including `source`, `requested_by` and `reason`.
2. An admin reviews it:
   - **Rejected:** the request closes and the requester is notified.
   - **Approved:** a REFUND transfer is created.
3. If the receiver has enough balance, the refund succeeds and the request is RESOLVED.
4. If the receiver does not have enough balance, the refund attempt FAILS with `INSUFFICIENT_FUNDS` and the request moves to APPROVED_WAITING_FUNDS.
5. Whenever that account receives money, a worker retries its approved-waiting requests, oldest first, by creating a new refund attempt. When one succeeds, the request is RESOLVED.
6. Both parties are notified at each step. Every admin decision is written to the audit log.

Notifications never affect whether a payment succeeds. There is no automatic reversal for silence.

## 9. Notifications vs webhooks

| | Notifications | Webhooks |
|---|---|---|
| Audience | Account owners (people) | A merchant's server |
| Content | "₹500 debited / credited" | Signed event: payment succeeded, etc. |
| Delivery | In-app (email optional later) | HTTP POST to the merchant's URL |
| Reliability | Best effort, shown in app | Retried until acknowledged |

Both are created from **outbox** rows written in the same transaction as the transfer, so a committed payment can never lose its events, and a rolled-back payment never sends any. Workers read the outbox and deliver.

### Notification rules

- A notification is created for every credit and debit, to the owner of each account.
-  The sender is also notified of a FAILED payment.
- Reversal request updates (opened, approved, rejected, resolved) notify both parties.
- Notification failures never change a payment.

### Webhook rules

- Signed with HMAC-SHA256 using a per-merchant secret, with a timestamp in the signature to prevent replays.
- Retried with exponential backoff and jitter.  Up to 8 attempts.
- After the last attempt the event goes to a dead-letter list visible on the merchant dashboard, with a manual replay button.
- Merchants should treat events as at-least-once and dedupe on the event id.

## 10. Authentication and security

### Login and payments

- The login identifier is the **phone number**, stored in one normalized format (E.164, e.g. `+919876543210`) with a unique constraint.
- Users log in with a **PIN**. Every payment also requires a separate **transaction PIN**.
- PINs are hashed (argon2 or bcrypt), never stored in plain text.
-  After 5 wrong PIN attempts the account is locked for 15 minutes. The lockout is tracked per phone number, on top of IP rate limiting.

### Biometric authentication

- Implemented with **WebAuthn (passkeys)**: the device's fingerprint or face unlock. Credentials live in a `webauthn_credentials` table.
- **Admins** authenticate with PIN and biometric.
- Optional for user and merchant accounts.
- **Compulsory for the system account.**  This means every top-up requires a fresh biometric check by the admin creating it.
- Built after the core money flow works. The table can exist in the schema from the start.

### Other security

- Merchant API keys are shown once, stored hashed, revocable, and rate limited per key.
- Role-based access control on every endpoint. A user can only see their own data.
- Rate limiting per IP and per account (token bucket in Redis).

## 11. Audit log and immutability

- `ledger_entries`, `audit_log` and `transfer_events` are **append-only**. The application database role has no UPDATE or DELETE permission on them, backed by triggers that reject changes.
- `transfers.status` may change only along allowed transitions (enforced by a trigger), and every change is recorded in `transfer_events`.
- The audit log records who did what and when: payments, logins, admin actions, top-ups, blocks and unblocks, reversal request decisions, flag actions, merchant log requests.
- Stretch goal: chain each audit row to the previous one with a hash so tampering is detectable.

## 12. Reconciliation job

A nightly job ( 2 AM IST) that checks the books for contradictions, like a bank closing its day. It checks:

1. Each account's stored balance equals the sum of its ledger entries.
2. Each transfer's debits equal its credits.
3. All balances sum to zero.
4. Every SUCCESSFUL transfer has its entries, and no other transfer has any.
5. `daily_usage` matches the ledger for the day.
6. No transfer is stuck in PENDING.
7. No transfer has more than one non-FAILED refund.
8. Outbox events are not stuck undelivered.

Results are saved in a `reconciliation_runs` table with the details of any mismatch and shown to admins. The job reports and alerts only. It never fixes data automatically.

## 13. Flag system (Phase 2)

Rule-based, no ML. Rules and thresholds live in a table so they are easy to change.

 starting rules:
- Amount above 80% of the daily limit
- More than 10 transfers in 1 minute from one account
- A new account (under 24 hours old) sending a large amount
- One account sending to many different recipients quickly
- Money going A→B→A quickly
- 5 or more failed payments in 10 minutes
- An amount more than 5× the account's 30-day average

Flow:
1. Phase 1: a flag is logged and appears in the admin review queue. Payments still go through.
2. Admins can also flag any payment by hand.
3. Phase 2 (later): high-risk payments are held for admin approval.

## 14. Dashboards

Three views, all with pagination and filters (date, type, status, amount, counterparty).

**User**
- Balance
- Own payment history and statuses
- Daily limit used and remaining
- Notifications
- Report-this-payment on any debit

**Merchant**
- Balance and history
- API keys and webhook settings
- Webhook delivery logs, failed events and replay
- Request payment logs from admin
- Request a refund for a received payment

**Admin**
- Reversal requests queue (disputes and merchant requests): approve or reject
- Merchant log requests: approve or reject
- Any account's balance and history
- Audit log viewer
- Top-ups from the system account (biometric required)
- Block and unblock accounts
- Flagged payments queue
- Reconciliation reports
