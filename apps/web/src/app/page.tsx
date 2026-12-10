'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, Lock, ShieldCheck, Zap } from 'lucide-react';

async function fetchReady(): Promise<{ status: string }> {
  try {
    const res = await fetch('/api/ready', { cache: 'no-store' });
    if (!res.ok) return { status: 'offline' };
    return (await res.json()) as { status: string };
  } catch {
    return { status: 'offline' };
  }
}

export default function HomePage() {
  const ready = useQuery({
    queryKey: ['system-ready'],
    queryFn: fetchReady,
    retry: false,
    refetchOnWindowFocus: false,
  });

  return (
    <main className="min-h-screen">
      {/* Navbar */}
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)]/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
          <Link href="/" prefetch={false} className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--accent)] text-base font-bold text-[var(--accent-foreground)]">
              ₹
            </span>
            <span className="text-lg font-bold tracking-tight text-[var(--accent)]">SuperPay</span>
          </Link>

          <div className="flex items-center gap-3">
            <span
              className="hidden items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-xs font-medium sm:inline-flex"
              aria-live="polite"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  ready.data?.status === 'ready'
                    ? 'bg-[var(--success)]'
                    : ready.data?.status === 'offline'
                      ? 'bg-[var(--danger)]'
                      : 'bg-[var(--warning)]'
                }`}
              />
              {ready.data?.status === 'ready'
                ? 'Core Ready'
                : ready.data?.status === 'offline'
                  ? 'Core Offline'
                  : 'Checking Core'}
            </span>
            <Link
              href="/login"
              prefetch={false}
              className="text-sm font-medium text-[var(--text-muted)] transition hover:text-[var(--text)]"
            >
              Sign in
            </Link>
            <Link
              href="/register"
              prefetch={false}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-foreground)] transition hover:bg-[var(--accent-hover)]"
            >
              Get started
            </Link>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="mx-auto max-w-3xl px-4 pt-20 pb-16 text-center sm:px-6 sm:pt-28">
        <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/20 bg-emerald-50 px-3.5 py-1.5 text-xs font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400">
          <ShieldCheck className="h-3.5 w-3.5" />
          Zero-sum double-entry simulated payments core
        </span>

        <h1 className="mt-6 text-5xl font-black tracking-tight text-[var(--text)] sm:text-7xl">
          Payments that{' '}
          <span className="text-[var(--accent)]">never</span>
          <br />
          lose money.
        </h1>

        <p className="mx-auto mt-6 max-w-xl text-lg leading-relaxed text-[var(--text-muted)]">
          SuperPay enforces every ledger invariant inside PostgreSQL—sorted row locks, append-only
          audit logs, atomic daily IST limits, idempotent retries, and nightly reconciliation.
        </p>

        <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Link
            href="/register"
            prefetch={false}
            className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-7 py-3.5 text-base font-semibold text-[var(--accent-foreground)] shadow-lg shadow-orange-500/25 transition hover:bg-[var(--accent-hover)]"
          >
            Get started <ArrowRight className="h-4 w-4" />
          </Link>
          <Link
            href="/login"
            prefetch={false}
            className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-7 py-3.5 text-base font-medium text-[var(--text)] transition hover:bg-[var(--surface-muted)]"
          >
            I already have an account
          </Link>
        </div>
      </section>

      {/* Feature cards */}
      <section className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
        <div className="grid gap-5 sm:grid-cols-3">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-400 to-blue-500 text-white">
              <Lock className="h-5 w-5" />
            </div>
            <h2 className="text-lg font-bold text-[var(--text)]">Immutable Ledger</h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
              Every successful transfer writes balanced debit/credit entries enforced by deferred
              DB triggers.
            </p>
          </div>

          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-fuchsia-400 to-pink-500 text-white">
              <Zap className="h-5 w-5" />
            </div>
            <h2 className="text-lg font-bold text-[var(--text)]">Idempotent by Design</h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
              Retries never double-charge, even under concurrent parallel requests or stale caches.
            </p>
          </div>

          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-teal-400 to-emerald-500 text-white">
              <CheckCircle2 className="h-5 w-5" />
            </div>
            <h2 className="text-lg font-bold text-[var(--text)]">Nightly Reconciliation</h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
              Nine automated checks verify zero-sum balances, limits, refunds, and audit hash
              chains.
            </p>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-[var(--border)]">
        <div className="mx-auto max-w-6xl px-4 py-8 text-xs text-[var(--text-muted)] sm:px-6">
          Simulated INR payments platform (whole rupees only). No real bank or UPI network involved.
        </div>
      </footer>
    </main>
  );
}
