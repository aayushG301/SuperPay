'use client';

import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { CheckCircle2, Loader2, Search, ShieldCheck, XCircle } from 'lucide-react';
import { formatINR } from '@superpay/shared';
import { AppShell, StatusPill } from '@/components/app-shell';
import { MoneyAmount } from '@/components/money-and-time';
import { useToast } from '@/components/toast';
import { ApiClientError, apiFetch } from '@/lib/api';

interface RecipientInfo {
  account_id: string;
  display_name: string;
  type: 'USER' | 'MERCHANT';
  masked_phone: string;
}

interface TransferResult {
  id: string;
  type: string;
  amount: number;
  status: 'CREATED' | 'PENDING' | 'SUCCESSFUL' | 'FAILED';
  failure_reason: string | null;
  failure_details?: Record<string, unknown>;
  reference: string | null;
  created_at: string;
}

type Step = 'RECIPIENT' | 'AMOUNT' | 'REVIEW' | 'RESULT';

export default function SendMoneyPage() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [step, setStep] = useState<Step>('RECIPIENT');
  const [phoneInput, setPhoneInput] = useState('');
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [recipient, setRecipient] = useState<RecipientInfo | null>(null);

  const [amountInput, setAmountInput] = useState('');
  const [referenceInput, setReferenceInput] = useState('');
  const [amountError, setAmountError] = useState<string | null>(null);

  // Idempotency key generated when reaching REVIEW, reused across retries for the same attempt
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const [txnPin, setTxnPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [recoveryMessage, setRecoveryMessage] = useState<string | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [resultTransfer, setResultTransfer] = useState<TransferResult | null>(null);

  async function handleLookup(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    setLookupError(null);
    setLookingUp(true);
    try {
      const data = await apiFetch<{ recipient: RecipientInfo }>(
        `/recipients/lookup?phone=${encodeURIComponent(phoneInput)}`,
      );
      setRecipient(data.recipient);
      setStep('AMOUNT');
    } catch (err) {
      setLookupError(err instanceof ApiClientError ? err.message : 'Lookup failed');
    } finally {
      setLookingUp(false);
    }
  }

  function handleContinueToReview(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    setAmountError(null);
    const parsed = Number(amountInput);
    if (!Number.isInteger(parsed) || parsed < 1) {
      setAmountError('Enter a whole rupee amount of at least ₹1.');
      return;
    }
    setIdempotencyKey(crypto.randomUUID());
    setPayError(null);
    setRecoveryMessage(null);
    setStep('REVIEW');
  }

  async function handlePay(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!recipient || !idempotencyKey || submitting) return;
    if (!/^[0-9]{6}$/.test(txnPin)) {
      setPayError('Transaction PIN must be 6 digits');
      return;
    }

    setSubmitting(true);
    setPayError(null);
    setRecoveryMessage(null);

    const parsedAmount = Number(amountInput);
    try {
      const data = await apiFetch<{ transfer: TransferResult }>('/transfers', {
        method: 'POST',
        headers: {
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({
          to_account_id: recipient.account_id,
          amount: parsedAmount,
          transaction_pin: txnPin,
          ...(referenceInput.trim() ? { reference: referenceInput.trim() } : {}),
        }),
      });
      setResultTransfer(data.transfer);
      setStep('RESULT');
      await queryClient.invalidateQueries({ queryKey: ['me-account'] });
      await queryClient.invalidateQueries({ queryKey: ['transfers-recent'] });
      pushToast(
        data.transfer.status === 'SUCCESSFUL' ? 'Payment successful' : 'Payment failed',
        data.transfer.status === 'SUCCESSFUL' ? 'success' : 'error',
      );
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === 'REQUEST_IN_PROGRESS') {
          setRecoveryMessage('We are checking your payment…');
          const found = await apiFetch<{ transfers: TransferResult[] }>(
            `/transfers?idempotency_key=${encodeURIComponent(idempotencyKey)}`,
          ).catch(() => null);
          const match = found?.transfers[0];
          if (match && (match.status === 'SUCCESSFUL' || match.status === 'FAILED')) {
            setResultTransfer(match);
            setStep('RESULT');
            return;
          }
          setPayError('Payment is still processing. Click Pay again to retry safely.');
        } else {
          setPayError(err.message);
        }
      } else {
        // Network / timeout error: never create a second key; check existing transfer by idempotency_key
        setRecoveryMessage('We are checking your payment…');
        const check = await apiFetch<{ transfers: TransferResult[] }>(
          `/transfers?idempotency_key=${encodeURIComponent(idempotencyKey)}`,
        ).catch(() => null);
        const existing = check?.transfers[0];
        if (existing && (existing.status === 'SUCCESSFUL' || existing.status === 'FAILED')) {
          setResultTransfer(existing);
          setStep('RESULT');
          return;
        }
        setPayError('Network error while confirming payment. Retry safely with the same attempt.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  function resetAttempt() {
    setRecipient(null);
    setPhoneInput('');
    setAmountInput('');
    setReferenceInput('');
    setTxnPin('');
    setIdempotencyKey(null);
    setResultTransfer(null);
    setPayError(null);
    setRecoveryMessage(null);
    setStep('RECIPIENT');
  }

  return (
    <AppShell allowedRoles={['USER', 'MERCHANT']}>
      <div className="mx-auto max-w-lg space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Send money</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Instant INR transfer protected by idempotent retry safety.
          </p>
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          {step === 'RECIPIENT' ? (
            <form onSubmit={(e) => void handleLookup(e)} className="space-y-4">
              <div>
                <label htmlFor="recipient-phone" className="mb-1.5 block text-sm font-medium">
                  Recipient phone number
                </label>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-3 left-3.5 h-4 w-4 text-[var(--text-muted)]" />
                  <input
                    id="recipient-phone"
                    type="tel"
                    required
                    value={phoneInput}
                    onChange={(e) => {
                      setPhoneInput(e.target.value);
                    }}
                    placeholder="9876543211 or +919876543211"
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2.5 pr-4 pl-10 text-sm outline-none focus:border-[var(--accent)]"
                  />
                </div>
                {lookupError ? (
                  <p role="alert" className="mt-1.5 text-xs text-[var(--danger)]">
                    {lookupError}
                  </p>
                ) : null}
              </div>

              <button
                type="submit"
                disabled={lookingUp}
                className="w-full rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-medium text-[var(--accent-foreground)] transition hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                {lookingUp ? 'Looking up…' : 'Find recipient'}
              </button>
            </form>
          ) : null}

          {step === 'AMOUNT' && recipient ? (
            <form onSubmit={handleContinueToReview} className="space-y-4">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/60 p-3.5 text-sm">
                <div className="font-medium">{recipient.display_name}</div>
                <div className="text-xs text-[var(--text-muted)]">
                  {recipient.masked_phone} · {recipient.type}
                </div>
              </div>

              <div>
                <label htmlFor="amount" className="mb-1.5 block text-sm font-medium">
                  Amount (INR, whole rupees)
                </label>
                <input
                  id="amount"
                  type="number"
                  min={1}
                  step={1}
                  required
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                  }}
                  placeholder="500"
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-lg font-semibold tabular-nums outline-none focus:border-[var(--accent)]"
                />
                {amountError ? (
                  <p className="mt-1 text-xs text-[var(--danger)]">{amountError}</p>
                ) : null}
              </div>

              <div>
                <label htmlFor="reference" className="mb-1.5 block text-sm font-medium">
                  Note / reference (optional)
                </label>
                <input
                  id="reference"
                  type="text"
                  maxLength={100}
                  value={referenceInput}
                  onChange={(e) => {
                    setReferenceInput(e.target.value);
                  }}
                  placeholder="Lunch, rent, invoice…"
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setStep('RECIPIENT');
                  }}
                  className="rounded-xl border border-violet-200 bg-gradient-to-r from-violet-100 to-white px-4 py-2.5 text-sm font-medium text-violet-700 transition hover:from-violet-200"
                >
                  Back
                </button>
                <button
                  type="submit"
                  className="flex-1 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-medium text-[var(--accent-foreground)]"
                >
                  Review payment
                </button>
              </div>
            </form>
          ) : null}

          {step === 'REVIEW' && recipient ? (
            <form onSubmit={(e) => void handlePay(e)} className="space-y-4">
              <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/60 p-4">
                <div className="flex justify-between text-sm">
                  <span className="text-[var(--text-muted)]">To</span>
                  <span className="font-medium">{recipient.display_name}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-[var(--text-muted)]">Amount</span>
                  <span className="text-lg font-semibold tabular-nums">
                    {formatINR(Number(amountInput))}
                  </span>
                </div>
                {referenceInput.trim() ? (
                  <div className="flex justify-between text-sm">
                    <span className="text-[var(--text-muted)]">Note</span>
                    <span>{referenceInput.trim()}</span>
                  </div>
                ) : null}
              </div>

              <div>
                <label htmlFor="txn-pin" className="mb-1.5 block text-sm font-medium">
                  Enter 6-digit Transaction PIN
                </label>
                <input
                  id="txn-pin"
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={txnPin}
                  onChange={(e) => {
                    setTxnPin(e.target.value);
                  }}
                  placeholder="••••••"
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-sm tracking-widest outline-none focus:border-[var(--accent)]"
                />
              </div>

              {recoveryMessage ? (
                <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-2.5 text-xs">
                  <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
                  <span>{recoveryMessage}</span>
                </div>
              ) : null}

              {payError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-[var(--danger)]"
                >
                  {payError}
                </div>
              ) : null}

              <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>Idempotency key: {idempotencyKey?.slice(0, 12)}…</span>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setIdempotencyKey(null);
                    setStep('AMOUNT');
                  }}
                  className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-medium disabled:opacity-50"
                >
                  Edit
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-medium text-[var(--accent-foreground)] disabled:opacity-60"
                >
                  {submitting ? 'Processing…' : `Pay ${formatINR(Number(amountInput))}`}
                </button>
              </div>
            </form>
          ) : null}

          {step === 'RESULT' && resultTransfer ? (
            <div className="space-y-4 text-center" aria-live="polite">
              {resultTransfer.status === 'SUCCESSFUL' ? (
                <CheckCircle2 className="mx-auto h-12 w-12 text-[var(--success)]" />
              ) : (
                <XCircle className="mx-auto h-12 w-12 text-[var(--danger)]" />
              )}
              <div className="text-2xl font-semibold">
                <MoneyAmount amount={resultTransfer.amount} />
              </div>
              <StatusPill status={resultTransfer.status} reason={resultTransfer.failure_reason} />

              {resultTransfer.failure_reason === 'DAILY_LIMIT_EXCEEDED' &&
              resultTransfer.failure_details ? (
                <p className="text-xs text-[var(--text-muted)]">
                  Remaining daily limit:{' '}
                  {formatINR(Number(resultTransfer.failure_details.remaining ?? 0))}
                </p>
              ) : null}

              <div className="flex justify-center gap-3 pt-2">
                <Link
                  href={`/history/${resultTransfer.id}`}
                  className="rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-medium"
                >
                  View receipt
                </Link>
                <button
                  type="button"
                  onClick={resetAttempt}
                  className="rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-foreground)]"
                >
                  New payment
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </AppShell>
  );
}
