'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, Lock, ShieldCheck, Zap } from 'lucide-react';

async function fetchReady(): Promise<{ status: string }> {
  const res = await fetch('/api/ready');
  if (!res.ok) {
    throw new Error('Backend not ready');
  }
  return (await res.json()) as { status: string };
}

export default function HomePage() {
  const ready = useQuery({
    queryKey: ['system-ready'],
    queryFn: fetchReady,
  });

  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-between px-6 py-12">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-foreground)] font-bold">
            ₹
          </div>
          <span className="text-lg font-semibold tracking-tight">SuperPay</span>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <span
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-xs font-medium"
            aria-live="polite"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                ready.data?.status === 'ready'
                  ? 'bg-[var(--success)]'
                  : ready.isError
                    ? 'bg-[var(--danger)]'
                    : 'bg-[var(--warning)]'
              }`}
            />
            {ready.data?.status === 'ready'
              ? 'Core Ready'
              : ready.isError
                ? 'Core Offline'
                : 'Checking Core'}
          </span>
        </div>
      </header>

      <section className="my-16 max-w-3xl space-y-6">
        <p className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-1 text-xs font-medium text-[var(--text-muted)]">
          <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent)]" />
          Zero-sum double-entry simulated payments core
        </p>
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
          Fast payments, verifiable money invariants.
        </h1>
        <p className="text-lg leading-relaxed text-[var(--text-muted)]">
          SuperPay enforces every ledger invariant inside PostgreSQL—sorted row locks, append-only
          audit logs, atomic daily IST limits, idempotent retries, and nightly reconciliation.
        </p>

        <div className="flex flex-wrap gap-3 pt-2">
          <Link
            href="/login"
            className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-medium text-[var(--accent-foreground)] transition hover:bg-[var(--accent-hover)]"
          >
            Sign in <ArrowRight className="h-4 w-4" />
          </Link>
          <Link
            href="/register"
            className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-3 text-sm font-medium transition hover:bg-[var(--surface-muted)]"
          >
            Create account
          </Link>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <Lock className="mb-3 h-5 w-5 text-[var(--accent)]" />
          <h2 className="font-medium">Immutable Ledger</h2>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Every successful transfer writes balanced debit/credit entries enforced by deferred DB
            triggers.
          </p>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <Zap className="mb-3 h-5 w-5 text-[var(--accent)]" />
          <h2 className="font-medium">Idempotent by Design</h2>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Retries never double-charge, even under concurrent parallel requests or stale caches.
          </p>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <CheckCircle2 className="mb-3 h-5 w-5 text-[var(--accent)]" />
          <h2 className="font-medium">Nightly Reconciliation</h2>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Nine automated checks verify zero-sum balances, limits, refunds, and audit hash chains.
          </p>
        </div>
      </section>

      <footer className="mt-12 border-t border-[var(--border)] pt-6 text-xs text-[var(--text-muted)]">
        Simulated INR payments platform (whole rupees only). No real bank or UPI network involved.
      </footer>
    </main>
  );
}

