'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { AppShell, StatusPill } from '@/components/app-shell';
import { IstTimestamp, MoneyAmount } from '@/components/money-and-time';
import { useToast } from '@/components/toast';
import { ApiClientError, apiFetch } from '@/lib/api';

interface AdminAccountDetail {
  account: {
    id: string;
    type: 'USER' | 'MERCHANT' | 'SYSTEM';
    balance: number;
    daily_send_limit: number | null;
    used_today: number;
    status: 'ACTIVE' | 'BLOCKED';
    blocked_reason: string | null;
    owner_name: string | null;
    owner_phone: string | null;
  };
  transfers: Array<{
    id: string;
    type: string;
    from_account_id: string;
    to_account_id: string;
    amount: number;
    status: string;
    failure_reason: string | null;
    reference: string | null;
    created_at: string;
  }>;
}

export default function AdminAccountDetailPage() {
  const params = useParams<{ id: string }>();
  const accountId = params.id;
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [blockReason, setBlockReason] = useState('');
  const [limitInput, setLimitInput] = useState('');
  const [busy, setBusy] = useState(false);

  const query = useQuery({
    queryKey: ['admin-account', accountId],
    queryFn: () => apiFetch<AdminAccountDetail>(`/admin/accounts/${accountId}`),
    enabled: Boolean(accountId),
  });

  const acc = query.data?.account;

  async function handleBlock() {
    if (!blockReason.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/admin/accounts/${accountId}/block`, {
        method: 'POST',
        body: JSON.stringify({ reason: blockReason.trim() }),
      });
      setBlockReason('');
      await queryClient.invalidateQueries({ queryKey: ['admin-account', accountId] });
      pushToast('Account blocked', 'success');
    } catch (err) {
      pushToast(err instanceof ApiClientError ? err.message : 'Block failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleUnblock() {
    setBusy(true);
    try {
      await apiFetch(`/admin/accounts/${accountId}/unblock`, { method: 'POST' });
      await queryClient.invalidateQueries({ queryKey: ['admin-account', accountId] });
      pushToast('Account unblocked', 'success');
    } catch (err) {
      pushToast(err instanceof ApiClientError ? err.message : 'Unblock failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateLimit(e: React.SyntheticEvent) {
    e.preventDefault();
    const val = limitInput.trim() === '' ? null : Number(limitInput);
    if (val !== null && (!Number.isInteger(val) || val <= 0)) {
      pushToast('Limit must be a positive integer or empty for unlimited', 'error');
      return;
    }
    setBusy(true);
    try {
      await apiFetch(`/admin/accounts/${accountId}/limit`, {
        method: 'PATCH',
        body: JSON.stringify({ daily_send_limit: val }),
      });
      setLimitInput('');
      await queryClient.invalidateQueries({ queryKey: ['admin-account', accountId] });
      pushToast('Daily limit updated', 'success');
    } catch (err) {
      pushToast(err instanceof ApiClientError ? err.message : 'Limit update failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell allowedRoles={['ADMIN']}>
      <div className="space-y-6">
        <Link
          href="/admin/accounts"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to accounts
        </Link>

        {query.isLoading || !acc ? (
          <div className="h-44 animate-pulse rounded-2xl bg-[var(--surface-muted)]" />
        ) : (
          <>
            <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h1 className="text-xl font-semibold">{acc.owner_name ?? 'Account'}</h1>
                  <p className="text-xs text-[var(--text-muted)]">
                    {acc.type} · {acc.owner_phone ?? 'System'} · {acc.id}
                  </p>
                  <div className="mt-3 text-3xl font-semibold">
                    <MoneyAmount amount={acc.balance} />
                  </div>
                </div>
                <StatusPill status={acc.status} reason={acc.blocked_reason} />
              </div>

              {acc.type !== 'SYSTEM' ? (
                <div className="mt-6 grid gap-4 border-t border-[var(--border)] pt-5 md:grid-cols-2">
                  <div className="space-y-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Access control
                    </h2>
                    {acc.status === 'ACTIVE' ? (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={blockReason}
                          onChange={(e) => {
                            setBlockReason(e.target.value);
                          }}
                          placeholder="Required reason to block…"
                          className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs outline-none"
                        />
                        <button
                          type="button"
                          disabled={busy || blockReason.trim().length < 3}
                          onClick={() => void handleBlock()}
                          className="rounded-xl bg-[var(--danger)] px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50"
                        >
                          Block
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleUnblock()}
                        className="rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)]"
                      >
                        Unblock account
                      </button>
                    )}
                  </div>

                  <form onSubmit={(e) => void handleUpdateLimit(e)} className="space-y-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Daily limit (current:{' '}
                      {acc.daily_send_limit !== null ? (
                        <MoneyAmount amount={acc.daily_send_limit} />
                      ) : (
                        'Unlimited'
                      )}
                      )
                    </h2>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        min={1}
                        value={limitInput}
                        onChange={(e) => {
                          setLimitInput(e.target.value);
                        }}
                        placeholder="New limit (blank = unlimited)"
                        className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs outline-none"
                      />
                      <button
                        type="submit"
                        disabled={busy}
                        className="rounded-xl border border-[var(--border)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--surface-muted)]"
                      >
                        Save
                      </button>
                    </div>
                  </form>
                </div>
              ) : null}
            </section>

            <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
              <div className="border-b border-[var(--border)] px-6 py-4 font-semibold">
                Recent transfers
              </div>
              <ul className="divide-y divide-[var(--border)]">
                {query.data?.transfers.map((t) => (
                  <li key={t.id} className="flex items-center justify-between px-6 py-3.5 text-sm">
                    <div>
                      <div className="font-medium">
                        {t.type} {t.reference ? `· ${t.reference}` : ''}
                      </div>
                      <div className="text-xs text-[var(--text-muted)]">
                        <IstTimestamp iso={t.created_at} />
                      </div>
                    </div>
                    <div className="text-right space-y-1">
                      <div className="font-semibold">
                        <MoneyAmount
                          amount={t.amount}
                          signed={t.from_account_id === acc.id ? 'OUT' : 'IN'}
                        />
                      </div>
                      <StatusPill status={t.status} reason={t.failure_reason} />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </div>
    </AppShell>
  );
}
