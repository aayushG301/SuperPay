'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Coins, Users } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { MoneyAmount } from '@/components/money-and-time';
import { apiFetch } from '@/lib/api';

interface AdminOverview {
  system_balance: number;
  money_in_circulation: number;
  open_reversal_requests: number;
  open_log_requests: number;
  open_flags: number;
  last_reconciliation: { status: string; finished_at: string } | null;
}

export default function AdminOverviewPage() {
  const query = useQuery({
    queryKey: ['admin-overview'],
    queryFn: () => apiFetch<{ overview: AdminOverview }>('/admin/overview').then((d) => d.overview),
  });

  const o = query.data;

  return (
    <AppShell allowedRoles={['ADMIN']}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Admin console</h1>
            <p className="text-sm text-[var(--text-muted)]">
              System liquidity, account controls, and operational queues.
            </p>
          </div>
          <div className="flex gap-2">
            <Link
              href="/admin/accounts"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-medium hover:bg-[var(--surface-muted)]"
            >
              <Users className="h-4 w-4" />
              Accounts
            </Link>
            <Link
              href="/admin/top-up"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
            >
              <Coins className="h-4 w-4" />
              Issue top-up
            </Link>
          </div>
        </div>

        {query.isLoading || !o ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-2xl bg-[var(--surface-muted)]" />
            ))}
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <p className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                Money in circulation
              </p>
              <div className="mt-2 text-2xl font-semibold">
                <MoneyAmount amount={o.money_in_circulation} animate />
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <p className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                System account balance
              </p>
              <div className="mt-2 text-2xl font-semibold">
                <MoneyAmount amount={o.system_balance} />
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <p className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                Open reversals
              </p>
              <div className="mt-2 text-2xl font-semibold tabular-nums">
                {o.open_reversal_requests}
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <p className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                Open flags
              </p>
              <div className="mt-2 text-2xl font-semibold tabular-nums">{o.open_flags}</div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
