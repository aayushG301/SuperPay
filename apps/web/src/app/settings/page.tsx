'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { KeyRound, Laptop, ShieldAlert } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { IstTimestamp } from '@/components/money-and-time';
import { useToast } from '@/components/toast';
import { ApiClientError, apiFetch } from '@/lib/api';

interface SessionItem {
  id: string;
  auth_level: string;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  is_current: boolean;
}

export default function SettingsPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [loginCur, setLoginCur] = useState('');
  const [loginNew, setLoginNew] = useState('');
  const [loginErr, setLoginErr] = useState<string | null>(null);
  const [loginSaving, setLoginSaving] = useState(false);

  const [txnCur, setTxnCur] = useState('');
  const [txnNew, setTxnNew] = useState('');
  const [txnErr, setTxnErr] = useState<string | null>(null);
  const [txnSaving, setTxnSaving] = useState(false);

  const sessionsQuery = useQuery({
    queryKey: ['auth-sessions'],
    queryFn: () => apiFetch<{ sessions: SessionItem[] }>('/auth/sessions').then((d) => d.sessions),
  });

  async function handlePinChange(type: 'login' | 'transaction', e: React.SyntheticEvent) {
    e.preventDefault();
    const isLogin = type === 'login';
    const setErr = isLogin ? setLoginErr : setTxnErr;
    const setSaving = isLogin ? setLoginSaving : setTxnSaving;
    setErr(null);
    setSaving(true);

    try {
      await apiFetch(isLogin ? '/auth/pin/change' : '/auth/transaction-pin/change', {
        method: 'POST',
        body: JSON.stringify({
          current_pin: isLogin ? loginCur : txnCur,
          new_pin: isLogin ? loginNew : txnNew,
        }),
      });
      pushToast('PIN updated. Please sign in again.', 'success');
      queryClient.clear();
      router.replace('/login');
    } catch (err) {
      setErr(err instanceof ApiClientError ? err.message : 'Failed to update PIN');
    } finally {
      setSaving(false);
    }
  }

  async function revokeSession(id: string, isCurrent: boolean) {
    try {
      await apiFetch(`/auth/sessions/${id}`, { method: 'DELETE' });
      if (isCurrent) {
        queryClient.clear();
        router.replace('/login');
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ['auth-sessions'] });
      pushToast('Session revoked', 'success');
    } catch (err) {
      pushToast(err instanceof ApiClientError ? err.message : 'Failed to revoke session', 'error');
    }
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-3xl space-y-6">
        <h1 className="text-2xl font-semibold tracking-tight">Security &amp; settings</h1>

        <div className="grid gap-4 md:grid-cols-2">
          <form
            onSubmit={(e) => void handlePinChange('login', e)}
            className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3"
          >
            <div className="flex items-center gap-2 font-medium">
              <KeyRound className="h-4 w-4 text-[var(--accent)]" />
              <h2>Change login PIN</h2>
            </div>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              required
              placeholder="Current 6-digit PIN"
              value={loginCur}
              onChange={(e) => {
                setLoginCur(e.target.value);
              }}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm outline-none focus:border-[var(--accent)]"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              required
              placeholder="New 6-digit PIN"
              value={loginNew}
              onChange={(e) => {
                setLoginNew(e.target.value);
              }}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm outline-none focus:border-[var(--accent)]"
            />
            {loginErr ? <p className="text-xs text-[var(--danger)]">{loginErr}</p> : null}
            <button
              type="submit"
              disabled={loginSaving}
              className="w-full rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-foreground)] disabled:opacity-60"
            >
              {loginSaving ? 'Updating…' : 'Update login PIN'}
            </button>
          </form>

          <form
            onSubmit={(e) => void handlePinChange('transaction', e)}
            className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3"
          >
            <div className="flex items-center gap-2 font-medium">
              <ShieldAlert className="h-4 w-4 text-[var(--accent)]" />
              <h2>Change transaction PIN</h2>
            </div>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              required
              placeholder="Current transaction PIN"
              value={txnCur}
              onChange={(e) => {
                setTxnCur(e.target.value);
              }}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm outline-none focus:border-[var(--accent)]"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              required
              placeholder="New transaction PIN"
              value={txnNew}
              onChange={(e) => {
                setTxnNew(e.target.value);
              }}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm outline-none focus:border-[var(--accent)]"
            />
            {txnErr ? <p className="text-xs text-[var(--danger)]">{txnErr}</p> : null}
            <button
              type="submit"
              disabled={txnSaving}
              className="w-full rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-foreground)] disabled:opacity-60"
            >
              {txnSaving ? 'Updating…' : 'Update transaction PIN'}
            </button>
          </form>
        </div>

        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
          <div className="flex items-center gap-2 border-b border-[var(--border)] px-5 py-4 font-medium">
            <Laptop className="h-4 w-4 text-[var(--accent)]" />
            <h2>Active sessions</h2>
          </div>
          {sessionsQuery.isLoading ? (
            <div className="p-5 space-y-2">
              <div className="h-12 animate-pulse rounded-xl bg-[var(--surface-muted)]" />
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {sessionsQuery.data?.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-4 px-5 py-3.5 text-sm">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 font-medium">
                      <span className="truncate">{s.user_agent ?? 'Browser session'}</span>
                      {s.is_current ? (
                        <span className="rounded-full bg-[var(--accent)]/15 px-2 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                          Current
                        </span>
                      ) : null}
                    </div>
                    <div className="text-xs text-[var(--text-muted)]">
                      {s.auth_level} · {s.ip ?? 'unknown IP'} · Last active{' '}
                      <IstTimestamp iso={s.last_seen_at} />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void revokeSession(s.id, s.is_current)}
                    className="rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--danger)] hover:bg-[var(--surface-muted)]"
                  >
                    Revoke
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </AppShell>
  );
}
