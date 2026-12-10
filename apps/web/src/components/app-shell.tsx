'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowLeftRight,
  Clock,
  Coins,
  LayoutDashboard,
  LogOut,
  Send,
  Settings,
  Shield,
  Users,
} from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import type { UserRole } from '@superpay/shared';
import { apiFetch } from '@/lib/api';
import { ThemeToggle } from './theme-toggle';

export interface MeUser {
  id: string;
  phone: string;
  name: string;
  role: UserRole;
  biometric_required: boolean;
  auth_level: 'PIN' | 'PIN_BIOMETRIC';
  account_id: string | null;
}

export function useCurrentUser() {
  return useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiFetch<{ user: MeUser }>('/auth/me').then((d) => d.user),
    staleTime: 60_000,
    retry: false,
  });
}

export function AppShell({
  children,
  allowedRoles,
}: {
  children: ReactNode;
  allowedRoles?: UserRole[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const { data: user, isLoading, isError } = useCurrentUser();

  useEffect(() => {
    if (!isLoading && (isError || !user)) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    } else if (user && allowedRoles && !allowedRoles.includes(user.role)) {
      router.replace(user.role === 'ADMIN' ? '/admin' : '/dashboard');
    }
  }, [isLoading, isError, user, allowedRoles, pathname, router]);

  async function handleLogout() {
    await apiFetch('/auth/logout', { method: 'POST' }).catch(() => undefined);
    queryClient.clear();
    router.replace('/login');
  }

  if (isLoading || !user) {
    return (
      <div className="mx-auto max-w-5xl p-6 space-y-4">
        <div className="h-12 w-full animate-pulse rounded-2xl bg-[var(--surface-muted)]" />
        <div className="h-44 w-full animate-pulse rounded-2xl bg-[var(--surface-muted)]" />
      </div>
    );
  }

  const userNav = [
    { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
    { href: '/send', label: 'Send', icon: Send },
    { href: '/history', label: 'History', icon: Clock },
    { href: '/settings', label: 'Settings', icon: Settings },
  ];

  const adminNav = [
    { href: '/admin', label: 'Overview', icon: Shield },
    { href: '/admin/accounts', label: 'Accounts', icon: Users },
    { href: '/admin/top-up', label: 'Top-up', icon: Coins },
    { href: '/settings', label: 'Settings', icon: Settings },
  ];

  const navItems = user.role === 'ADMIN' ? adminNav : userNav;

  return (
    <div className="min-h-screen pb-20 sm:pb-8">
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--surface)]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-6">
            <Link
              href={user.role === 'ADMIN' ? '/admin' : '/dashboard'}
              className="flex items-center gap-2 font-semibold tracking-tight"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent)] text-sm font-bold text-[var(--accent-foreground)]">
                ₹
              </span>
              <span>SuperPay</span>
            </Link>

            <nav className="hidden items-center gap-1 sm:flex" aria-label="Main navigation">
              {navItems.map((item) => {
                const active =
                  pathname === item.href ||
                  (item.href !== '/admin' &&
                    item.href !== '/dashboard' &&
                    pathname.startsWith(item.href));
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium transition ${
                      active
                        ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                        : 'text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="hidden text-right text-xs sm:block">
              <div className="font-medium">{user.name}</div>
              <div className="text-[var(--text-muted)]">{user.role}</div>
            </div>
            <ThemeToggle />
            <button
              type="button"
              onClick={() => void handleLogout()}
              aria-label="Sign out"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--text-muted)] transition hover:bg-[var(--surface-muted)] hover:text-[var(--text)]"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">{children}</main>

      <nav
        aria-label="Mobile navigation"
        className="fixed right-0 bottom-0 left-0 z-30 flex justify-around border-t border-[var(--border)] bg-[var(--surface)] px-2 py-2 sm:hidden"
      >
        {navItems.map((item) => {
          const active = pathname === item.href;
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center gap-0.5 rounded-lg px-3 py-1 text-[11px] font-medium ${
                active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
              }`}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export function StatusPill({ status, reason }: { status: string; reason?: string | null }) {
  const styles =
    status === 'SUCCESSFUL' || status === 'ACTIVE'
      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
      : status === 'FAILED' || status === 'BLOCKED'
        ? 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20'
        : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20';

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${styles}`}
    >
      <ArrowLeftRight className="h-3 w-3 hidden" />
      {status}
      {reason ? ` · ${reason}` : ''}
    </span>
  );
}
