'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { registerSchema, type RegisterInput } from '@superpay/shared';
import { useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { ApiClientError, apiFetch } from '@/lib/api';
import { ThemeToggle } from '@/components/theme-toggle';

export default function RegisterPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useForm<RegisterInput>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      name: '',
      phone: '',
      role: 'USER',
      business_name: undefined,
      pin: '',
      transaction_pin: '',
    },
  });

  const role = form.watch('role');

  async function onSubmit(values: RegisterInput) {
    setServerError(null);
    const payload =
      values.role === 'USER'
        ? {
            name: values.name,
            phone: values.phone,
            role: 'USER' as const,
            pin: values.pin,
            transaction_pin: values.transaction_pin,
          }
        : values;

    try {
      await apiFetch('/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      await queryClient.invalidateQueries({ queryKey: ['auth-me'] });
      router.replace('/dashboard');
    } catch (err) {
      setServerError(err instanceof ApiClientError ? err.message : 'Registration failed');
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
          <UserPlus className="h-5 w-5 text-[var(--accent)]" />
          <h1 className="text-xl font-semibold">Create account</h1>
        </div>

        <form onSubmit={(e) => void form.handleSubmit(onSubmit)(e)} className="space-y-4">
          <div>
            <label htmlFor="role" className="mb-1.5 block text-sm font-medium">
              Account type
            </label>
            <select
              id="role"
              {...form.register('role')}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            >
              <option value="USER">Personal User</option>
              <option value="MERCHANT">Merchant</option>
            </select>
          </div>

          <div>
            <label htmlFor="name" className="mb-1.5 block text-sm font-medium">
              Full name
            </label>
            <input
              id="name"
              type="text"
              placeholder="Aarav Sharma"
              {...form.register('name')}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            />
            {form.formState.errors.name ? (
              <p className="mt-1 text-xs text-[var(--danger)]">
                {form.formState.errors.name.message}
              </p>
            ) : null}
          </div>

          {role === 'MERCHANT' ? (
            <div>
              <label htmlFor="business_name" className="mb-1.5 block text-sm font-medium">
                Business name
              </label>
              <input
                id="business_name"
                type="text"
                placeholder="FreshMart Retail"
                {...form.register('business_name')}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
              />
              {form.formState.errors.business_name ? (
                <p className="mt-1 text-xs text-[var(--danger)]">
                  {form.formState.errors.business_name.message}
                </p>
              ) : null}
            </div>
          ) : null}

          <div>
            <label htmlFor="phone" className="mb-1.5 block text-sm font-medium">
              Phone number (India / E.164)
            </label>
            <input
              id="phone"
              type="tel"
              placeholder="9876543210"
              {...form.register('phone')}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            />
            {form.formState.errors.phone ? (
              <p className="mt-1 text-xs text-[var(--danger)]">
                {form.formState.errors.phone.message}
              </p>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="pin" className="mb-1.5 block text-sm font-medium">
                Login PIN
              </label>
              <input
                id="pin"
                type="password"
                inputMode="numeric"
                maxLength={6}
                placeholder="6 digits"
                {...form.register('pin')}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
              />
              {form.formState.errors.pin ? (
                <p className="mt-1 text-xs text-[var(--danger)]">
                  {form.formState.errors.pin.message}
                </p>
              ) : null}
            </div>

            <div>
              <label htmlFor="transaction_pin" className="mb-1.5 block text-sm font-medium">
                Transaction PIN
              </label>
              <input
                id="transaction_pin"
                type="password"
                inputMode="numeric"
                maxLength={6}
                placeholder="6 digits"
                {...form.register('transaction_pin')}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
              />
              {form.formState.errors.transaction_pin ? (
                <p className="mt-1 text-xs text-[var(--danger)]">
                  {form.formState.errors.transaction_pin.message}
                </p>
              ) : null}
            </div>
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
            {form.formState.isSubmitting ? 'Creating account…' : 'Create account'}
          </button>
        </form>

        <p className="mt-5 text-center text-xs text-[var(--text-muted)]">
          Already registered?{' '}
          <Link href="/login" className="font-medium text-[var(--accent)] hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
