'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { AppShell, StatusPill } from '@/components/app-shell';
import { IstTimestamp, MoneyAmount } from '@/components/money-and-time';
import { apiFetch } from '@/lib/api';

interface TransferDetail {
  transfer: {
    id: string;
    type: string;
    direction: 'IN' | 'OUT';
    from_name: string;
    to_name: string;
    amount: number;
    status: string;
    failure_reason: string | null;
    reference: string | null;
    idempotency_key: string;
    reversed: boolean;
    can_dispute: boolean;
    created_at: string;
  };
  events: Array<{
    id: string;
    from_status: string | null;
    to_status: string;
    reason: string | null;
    created_at: string;
  }>;
}

export default function TransferDetailPage() {
  const params = useParams<{ id: string }>();
  const transferId = params.id;

  const query = useQuery({
    queryKey: ['transfer-detail', transferId],
    queryFn: () => apiFetch<TransferDetail>(`/transfers/${transferId}`),
    enabled: Boolean(transferId),
  });

  const t = query.data?.transfer;

  return (
    <AppShell allowedRoles={['USER', 'MERCHANT']}>
      <div className="mx-auto max-w-2xl space-y-5">
        <Link
          href="/history"
          className="inline-flex items-center gap-1.5 rounded-full border border-violet-200 bg-gradient-to-r from-violet-100 to-white px-3 py-1 text-xs font-medium text-violet-700 transition hover:from-violet-200"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to history
        </Link>

        {query.isLoading ? (
          <div className="h-56 animate-pulse rounded-2xl bg-[var(--surface-muted)]" />
        ) : t ? (
          <>
            <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs text-[var(--text-muted)]">{t.type}</p>
                  <div className="mt-1 text-3xl font-semibold">
                    <MoneyAmount amount={t.amount} signed={t.direction} />
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {t.reversed ? (
                    <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-600 dark:text-amber-400">
                      Reversed
                    </span>
                  ) : null}
                  <StatusPill status={t.status} reason={t.failure_reason} />
                </div>
              </div>

              <dl className="grid gap-3 border-t border-[var(--border)] pt-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-[var(--text-muted)]">From</dt>
                  <dd className="font-medium">{t.from_name}</dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--text-muted)]">To</dt>
                  <dd className="font-medium">{t.to_name}</dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--text-muted)]">Created (IST)</dt>
                  <dd>
                    <IstTimestamp iso={t.created_at} />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--text-muted)]">Reference</dt>
                  <dd>{t.reference ?? '—'}</dd>
                </div>
              </dl>
            </section>

            <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
              <h2 className="mb-4 text-sm font-semibold">Status timeline</h2>
              <ol className="space-y-3">
                {query.data?.events.map((ev) => (
                  <li key={ev.id} className="flex items-center justify-between text-xs">
                    <div>
                      <span className="font-medium">
                        {ev.from_status ? `${ev.from_status} → ${ev.to_status}` : ev.to_status}
                      </span>
                      {ev.reason ? (
                        <span className="ml-2 text-[var(--text-muted)]">({ev.reason})</span>
                      ) : null}
                    </div>
                    <span className="text-[var(--text-muted)]">
                      <IstTimestamp iso={ev.created_at} />
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          </>
        ) : (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-sm text-[var(--text-muted)]">
            Transfer not found.
          </div>
        )}
      </div>
    </AppShell>
  );
}
