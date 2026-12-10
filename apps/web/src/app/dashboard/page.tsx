'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { ArrowDownLeft, ArrowUpRight, Send } from 'lucide-react';
import { AppShell, StatusPill } from '@/components/app-shell';
import { IstTimestamp, MoneyAmount } from '@/components/money-and-time';
import { apiFetch } from '@/lib/api';

interface AccountSummary {
  id: string;
  type: 'USER' | 'MERCHANT';
  balance: number;
  daily_send_limit: number | null;
  used_today: number;
  remaining_today: number | null;
  status: 'ACTIVE' | 'BLOCKED';
}

interface TransferItem {
  id: string;
  type: string;
  direction: 'IN' | 'OUT';
  from_name: string;
  to_name: string;
  amount: number;
  status: string;
  failure_reason: string | null;
  reference: string | null;
  reversed: boolean;
  created_at: string;
}

export default function DashboardPage() {
  const accountQuery = useQuery({
    queryKey: ['me-account'],
    queryFn: () => apiFetch<{ account: AccountSummary }>('/me/account').then((d) => d.account),
  });

  const recentQuery = useQuery({
    queryKey: ['transfers-recent'],
    queryFn: () => apiFetch<{ transfers: TransferItem[] }>('/transfers?limit=8'),
  });

  const acc = accountQuery.data;
  const limitPct =
    acc && acc.daily_send_limit
      ? Math.min(100, Math.round((acc.used_today / acc.daily_send_limit) * 100))
      : 0;

  return (
    <AppShell allowedRoles={['USER', 'MERCHANT']}>
      <div className="space-y-6">
        <div className="grid gap-4 md:grid-cols-3">
          <section className="md:col-span-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            {accountQuery.isLoading ? (
              <div className="space-y-3">
                <div className="h-4 w-28 animate-pulse rounded bg-[var(--surface-muted)]" />
                <div className="h-10 w-48 animate-pulse rounded bg-[var(--surface-muted)]" />
              </div>
            ) : acc ? (
              <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-end">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                    Available balance
                  </p>
                  <div className="mt-2 text-4xl font-semibold tracking-tight">
                    <MoneyAmount amount={acc.balance} animate />
                  </div>
                  <div className="mt-2 flex items-center gap-2 text-xs text-[var(--text-muted)]">
                    <StatusPill status={acc.status} />
                    <span>Account ID: {acc.id.slice(0, 8)}…</span>
                  </div>
                </div>
                <Link
                  href="/send"
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-medium text-[var(--accent-foreground)] transition hover:bg-[var(--accent-hover)]"
                >
                  <Send className="h-4 w-4" />
                  Send money
                </Link>
              </div>
            ) : null}
          </section>

          <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <p className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
              Daily IST limit
            </p>
            {accountQuery.isLoading ? (
              <div className="mt-4 h-16 animate-pulse rounded-xl bg-[var(--surface-muted)]" />
            ) : acc ? (
              <div className="mt-3 space-y-3">
                <div className="flex items-baseline justify-between">
                  <span className="text-lg font-semibold">
                    <MoneyAmount amount={acc.used_today} />
                  </span>
                  <span className="text-xs text-[var(--text-muted)]">
                    of{' '}
                    {acc.daily_send_limit !== null ? (
                      <MoneyAmount amount={acc.daily_send_limit} />
                    ) : (
                      'Unlimited'
                    )}
                  </span>
                </div>
                <div
                  className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]"
                  role="progressbar"
                  aria-valuenow={limitPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="h-full rounded-full bg-[var(--accent)] transition-all"
                    style={{ width: `${limitPct}%` }}
                  />
                </div>
                {acc.remaining_today !== null ? (
                  <p className="text-xs text-[var(--text-muted)]">
                    Remaining today: <MoneyAmount amount={acc.remaining_today} />
                  </p>
                ) : null}
              </div>
            ) : null}
          </section>
        </div>

        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
          <div className="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
            <h2 className="font-semibold">Recent activity</h2>
            <Link
              href="/history"
              className="text-xs font-medium text-[var(--accent)] hover:underline"
            >
              View all
            </Link>
          </div>

          {recentQuery.isLoading ? (
            <div className="space-y-3 p-6">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-14 animate-pulse rounded-xl bg-[var(--surface-muted)]" />
              ))}
            </div>
          ) : recentQuery.data && recentQuery.data.transfers.length > 0 ? (
            <ul className="divide-y divide-[var(--border)]">
              {recentQuery.data.transfers.map((t) => (
                <li key={t.id}>
                  <Link
                    href={`/history/${t.id}`}
                    className="flex items-center justify-between gap-4 px-6 py-4 transition hover:bg-[var(--surface-muted)]/50"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                          t.direction === 'IN'
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : 'bg-slate-500/10 text-[var(--text-muted)]'
                        }`}
                      >
                        {t.direction === 'IN' ? (
                          <ArrowDownLeft className="h-4 w-4" />
                        ) : (
                          <ArrowUpRight className="h-4 w-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">
                          {t.direction === 'IN' ? t.from_name : t.to_name}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                          <span>{t.type}</span>
                          <span>·</span>
                          <IstTimestamp iso={t.created_at} />
                          {t.reference ? (
                            <>
                              <span>·</span>
                              <span className="truncate">{t.reference}</span>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0 space-y-1">
                      <div
                        className={`text-sm font-semibold ${
                          t.status === 'FAILED'
                            ? 'text-[var(--text-muted)] line-through'
                            : t.direction === 'IN'
                              ? 'text-[var(--success)]'
                              : ''
                        }`}
                      >
                        <MoneyAmount amount={t.amount} signed={t.direction} />
                      </div>
                      <StatusPill status={t.status} reason={t.failure_reason} />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-6 py-12 text-center text-sm text-[var(--text-muted)]">
              No transfers yet. Send a payment to see your activity here.
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
