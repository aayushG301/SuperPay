'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { loginSchema, type LoginInput } from '@superpay/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { ApiClientError, apiFetch } from '@/lib/api';
import { ThemeToggle } from '@/components/theme-toggle';

export default function LoginPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { phone: '', pin: '' },
  });

  async function onSubmit(values: LoginInput) {
    setServerError(null);
    try {
      const data = await apiFetch<{ user: { role: 'USER' | 'MERCHANT' | 'ADMIN' } }>(
        '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify(values),
        },
      );
      await queryClient.invalidateQueries({ queryKey: ['auth-me'] });
      const params = new URLSearchParams(window.location.search);
      const next = params.get('next');
      if (next && next.startsWith('/')) {
        router.replace(next);
      } else {
        router.replace(data.user.role === 'ADMIN' ? '/admin' : '/dashboard');
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === 'ACCOUNT_LOCKED' && typeof err.details?.retry_after_seconds === 'number') {
          setServerError(`${err.message} (retry in ${err.details.retry_after_seconds}s)`);
        } else {
          setServerError(err.message);
        }
      } else {
        setServerError('Unable to sign in. Please try again.');
      }
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-10">
      <div className="mb-6 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2 font-semibold">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent)] text-sm font-bold text-[var(--accent-foreground)]">
            ₹
          </span>
          <span>SuperPay</span>
        </Link>
        <ThemeToggle />
      </div>

      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm">
        <div className="mb-5 flex items-center gap-2">
          <Lock className="h-5 w-5 text-[var(--accent)]" />
          <h1 className="text-xl font-semibold">Sign in</h1>
        </div>

        <form onSubmit={(e) => void form.handleSubmit(onSubmit)(e)} className="space-y-4">
          <div>
            <label htmlFor="phone" className="mb-1.5 block text-sm font-medium">
              Phone number
            </label>
            <input
              id="phone"
              type="tel"
              placeholder="+91 98765 43210"
              autoComplete="tel"
              {...form.register('phone')}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            />
            {form.formState.errors.phone ? (
              <p className="mt-1 text-xs text-[var(--danger)]">
                {form.formState.errors.phone.message}
              </p>
            ) : null}
          </div>

          <div>
            <label htmlFor="pin" className="mb-1.5 block text-sm font-medium">
              6-digit Login PIN
            </label>
            <input
              id="pin"
              type="password"
              inputMode="numeric"
              maxLength={6}
              placeholder="••••••"
              {...form.register('pin')}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-sm tracking-widest outline-none focus:border-[var(--accent)]"
            />
            {form.formState.errors.pin ? (
              <p className="mt-1 text-xs text-[var(--danger)]">
                {form.formState.errors.pin.message}
              </p>
            ) : null}
          </div>

          {serverError ? (
            <div
              role="alert"
              className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-[var(--danger)]"
            >
              {serverError}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={form.formState.isSubmitting}
            className="w-full rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-medium text-[var(--accent-foreground)] transition hover:bg-[var(--accent-hover)] disabled:opacity-60"
          >
            {form.formState.isSubmitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <p className="mt-5 text-center text-xs text-[var(--text-muted)]">
          New to SuperPay?{' '}
          <Link href="/register" className="font-medium text-[var(--accent)] hover:underline">
            Create an account
          </Link>
        </p>
      </div>
    </main>
  );
}
