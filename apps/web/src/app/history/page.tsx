'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { AppShell, StatusPill } from '@/components/app-shell';
import { IstTimestamp, MoneyAmount } from '@/components/money-and-time';
import { apiFetch } from '@/lib/api';

interface HistoryItem {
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

export default function HistoryPage() {
  const [direction, setDirection] = useState<string>('');
  const [type, setType] = useState<string>('');
  const [status, setStatus] = useState<string>('');

  const query = useInfiniteQuery({
    queryKey: ['transfers-history', direction, type, status],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '20' });
      if (direction) params.set('direction', direction);
      if (type) params.set('type', type);
      if (status) params.set('status', status);
      if (pageParam) params.set('cursor', pageParam);
      return apiFetch<{ transfers: HistoryItem[]; next_cursor: string | null }>(
        `/transfers?${params.toString()}`,
      );
    },
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
  });

  const items = query.data?.pages.flatMap((p) => p.transfers) ?? [];

  return (
    <AppShell allowedRoles={['USER', 'MERCHANT']}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-2xl font-semibold tracking-tight">Payment history</h1>
          <div className="flex flex-wrap gap-2">
            <select
              aria-label="Filter direction"
              value={direction}
              onChange={(e) => {
                setDirection(e.target.value);
              }}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs"
            >
              <option value="">All directions</option>
              <option value="out">Sent</option>
              <option value="in">Received</option>
            </select>
            <select
              aria-label="Filter type"
              value={type}
              onChange={(e) => {
                setType(e.target.value);
              }}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs"
            >
              <option value="">All types</option>
              <option value="P2P">P2P</option>
              <option value="MERCHANT_PAYMENT">Merchant</option>
              <option value="TOP_UP">Top-up</option>
              <option value="REFUND">Refund</option>
            </select>
            <select
              aria-label="Filter status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
              }}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs"
            >
              <option value="">All statuses</option>
              <option value="SUCCESSFUL">Successful</option>
              <option value="FAILED">Failed</option>
              <option value="PENDING">Pending</option>
            </select>
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
          {query.isLoading ? (
            <div className="space-y-3 p-6">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-14 animate-pulse rounded-xl bg-[var(--surface-muted)]" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-[var(--text-muted)]">
              No transfers match your filters.
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {items.map((t) => (
                <li key={t.id}>
                  <Link
                    href={`/history/${t.id}`}
                    className="flex items-center justify-between gap-4 px-6 py-4 transition hover:bg-[var(--surface-muted)]/50"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">
                          {t.direction === 'IN' ? t.from_name : t.to_name}
                        </span>
                        {t.reversed ? (
                          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                            Reversed
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                        <span>{t.type}</span>
                        <span>·</span>
                        <IstTimestamp iso={t.created_at} />
                        {t.reference ? (
                          <>
                            <span>·</span>
                            <span>{t.reference}</span>
                          </>
                        ) : null}
                      </div>
                    </div>
                    <div className="text-right shrink-0 space-y-1">
                      <div className="text-sm font-semibold">
                        <MoneyAmount amount={t.amount} signed={t.direction} />
                      </div>
                      <StatusPill status={t.status} reason={t.failure_reason} />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}

          {query.hasNextPage ? (
            <div className="border-t border-[var(--border)] p-4 text-center">
              <button
                type="button"
                onClick={() => void query.fetchNextPage()}
                disabled={query.isFetchingNextPage}
                className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-medium hover:bg-[var(--surface-muted)]"
              >
                {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </AppShell>
  );
}
