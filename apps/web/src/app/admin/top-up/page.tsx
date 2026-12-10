'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { CheckCircle2, Coins } from 'lucide-react';
import { formatINR } from '@superpay/shared';
import { AppShell } from '@/components/app-shell';
import { useToast } from '@/components/toast';
import { ApiClientError, apiFetch } from '@/lib/api';

interface AccountOption {
  id: string;
  type: 'USER' | 'MERCHANT' | 'SYSTEM';
  balance: number;
  owner_name: string | null;
  owner_phone: string | null;
}

export default function AdminTopUpPage() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [targetId, setTargetId] = useState('');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [txnPin, setTxnPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successAmount, setSuccessAmount] = useState<number | null>(null);

  const accountsQuery = useQuery({
    queryKey: ['admin-accounts-picker'],
    queryFn: () =>
      apiFetch<{ accounts: AccountOption[] }>('/admin/accounts?limit=100').then((d) =>
        d.accounts.filter((a) => a.type !== 'SYSTEM'),
      ),
  });

  async function handleTopUp(e: React.SyntheticEvent) {
    e.preventDefault();
    setError(null);
    setSuccessAmount(null);
    const num = Number(amount);
    if (!targetId || !Number.isInteger(num) || num < 1) {
      setError('Select an account and enter a valid whole-rupee amount.');
      return;
    }

    setSubmitting(true);
    try {
      const idemKey = crypto.randomUUID();
      await apiFetch('/admin/top-ups', {
        method: 'POST',
        headers: { 'Idempotency-Key': idemKey },
        body: JSON.stringify({
          target_account_id: targetId,
          amount: num,
          transaction_pin: txnPin,
          ...(reference.trim() ? { reference: reference.trim() } : {}),
        }),
      });
      setSuccessAmount(num);
      setAmount('');
      setReference('');
      setTxnPin('');
      await queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
      await queryClient.invalidateQueries({ queryKey: ['admin-accounts-picker'] });
      pushToast(`Issued ${formatINR(num)} top-up`, 'success');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Top-up failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AppShell allowedRoles={['ADMIN']}>
      <div className="mx-auto max-w-lg space-y-6">
        <div className="flex items-center gap-2">
          <Coins className="h-6 w-6 text-[var(--accent)]" />
          <h1 className="text-2xl font-semibold tracking-tight">Issue system top-up</h1>
        </div>

        <form
          onSubmit={(e) => void handleTopUp(e)}
          className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-4"
        >
          <div>
            <label htmlFor="target-account" className="mb-1.5 block text-sm font-medium">
              Target account
            </label>
            <select
              id="target-account"
              required
              value={targetId}
              onChange={(e) => {
                setTargetId(e.target.value);
              }}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            >
              <option value="">Select user or merchant…</option>
              {accountsQuery.data?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.owner_name ?? a.id} ({a.owner_phone ?? a.type}) — {formatINR(a.balance)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="topup-amount" className="mb-1.5 block text-sm font-medium">
              Amount (INR, max ₹1,00,00,000)
            </label>
            <input
              id="topup-amount"
              type="number"
              min={1}
              max={10_000_000}
              step={1}
              required
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
              }}
              placeholder="5000"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-lg font-semibold tabular-nums outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label htmlFor="topup-ref" className="mb-1.5 block text-sm font-medium">
              Reference (optional)
            </label>
            <input
              id="topup-ref"
              type="text"
              maxLength={100}
              value={reference}
              onChange={(e) => {
                setReference(e.target.value);
              }}
              placeholder="Admin liquidity grant"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label htmlFor="admin-txn-pin" className="mb-1.5 block text-sm font-medium">
              Admin Transaction PIN
            </label>
            <input
              id="admin-txn-pin"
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

          {error ? (
            <div
              role="alert"
              className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-[var(--danger)]"
            >
              {error}
            </div>
          ) : null}

          {successAmount !== null ? (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-[var(--success)]">
              <CheckCircle2 className="h-4 w-4" />
              <span>Successfully issued {formatINR(successAmount)} from the SYSTEM account.</span>
            </div>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-medium text-[var(--accent-foreground)] transition hover:bg-[var(--accent-hover)] disabled:opacity-60"
          >
            {submitting ? 'Issuing top-up…' : 'Issue top-up'}
          </button>
        </form>
      </div>
    </AppShell>
  );
}
