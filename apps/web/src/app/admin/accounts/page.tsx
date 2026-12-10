'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Search } from 'lucide-react';
import { AppShell, StatusPill } from '@/components/app-shell';
import { MoneyAmount } from '@/components/money-and-time';
import { apiFetch } from '@/lib/api';

interface AdminAccountRow {
  id: string;
  type: 'USER' | 'MERCHANT' | 'SYSTEM';
  balance: number;
  daily_send_limit: number | null;
  status: 'ACTIVE' | 'BLOCKED';
  owner_name: string | null;
  owner_phone: string | null;
}

export default function AdminAccountsPage() {
  const [search, setSearch] = useState('');

  const query = useQuery({
    queryKey: ['admin-accounts', search],
    queryFn: () => {
      const qs = search.trim() ? `?q=${encodeURIComponent(search.trim())}` : '';
      return apiFetch<{ accounts: AdminAccountRow[] }>(`/admin/accounts${qs}`).then(
        (d) => d.accounts,
      );
    },
  });

  return (
    <AppShell allowedRoles={['ADMIN']}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-2xl font-semibold tracking-tight">Accounts</h1>
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[var(--text-muted)]" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
              }}
              placeholder="Search phone, name, or UUID…"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] py-2 pr-3 pl-9 text-sm outline-none focus:border-[var(--accent)]"
            />
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
          {query.isLoading ? (
            <div className="space-y-3 p-6">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-12 animate-pulse rounded-xl bg-[var(--surface-muted)]" />
              ))}
            </div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border)] bg-[var(--surface-muted)]/50 text-xs text-[var(--text-muted)]">
                <tr>
                  <th className="px-5 py-3 font-medium">Owner</th>
                  <th className="px-5 py-3 font-medium">Type</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 text-right font-medium">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {query.data?.map((a) => (
                  <tr key={a.id} className="hover:bg-[var(--surface-muted)]/40">
                    <td className="px-5 py-3.5">
                      <Link href={`/admin/accounts/${a.id}`} className="font-medium hover:underline">
                        {a.owner_name ?? 'Account'}
                      </Link>
                      {a.owner_phone ? (
                        <div className="text-xs text-[var(--text-muted)]">{a.owner_phone}</div>
                      ) : null}
                    </td>
                    <td className="px-5 py-3.5 text-xs">{a.type}</td>
                    <td className="px-5 py-3.5">
                      <StatusPill status={a.status} />
                    </td>
                    <td className="px-5 py-3.5 text-right font-semibold">
                      <MoneyAmount amount={a.balance} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </AppShell>
  );
}
