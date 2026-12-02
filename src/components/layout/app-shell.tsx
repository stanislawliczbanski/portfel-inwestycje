'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowLeftRight,
  BarChart3,
  Coins,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  RefreshCw,
  Scale,
  Settings,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

const NAV_ITEMS = [
  { href: '/', label: 'Pulpit', icon: LayoutDashboard },
  { href: '/balance', label: 'Balans', icon: Scale },
  { href: '/positions', label: 'Pozycje', icon: TrendingUp },
  { href: '/transactions', label: 'Operacje', icon: ArrowLeftRight },
  { href: '/dividends', label: 'Dywidendy', icon: Coins },
  { href: '/import', label: 'Import XTB', icon: Upload },
  { href: '/settings', label: 'Ustawienia', icon: Settings },
];

export function AppShell({
  userEmail,
  children,
}: {
  userEmail: string | null;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  async function handleSync() {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const res = await fetch('/api/sync-market', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setSyncMsg(data.error || 'Błąd odświeżania');
      } else {
        setSyncMsg(
          `Zaktualizowano: ${data.pricesUpserted ?? 0} cen, ${data.fxUpserted ?? 0} kursów NBP`
        );
        router.refresh();
      }
    } catch {
      setSyncMsg('Błąd połączenia podczas synchronizacji');
    } finally {
      setSyncing(false);
    }
  }

  async function handleSignOut() {
    try {
      const supabase = createSupabaseBrowserClient();
      await supabase.auth.signOut();
    } finally {
      router.push('/login');
      router.refresh();
    }
  }

  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-800/80 bg-slate-900/50 lg:flex">
        <div className="flex h-16 items-center gap-3 border-b border-slate-800/80 px-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
            <BarChart3 className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight text-white">
              Portfel Inwestycje
            </div>
            <div className="text-[11px] text-slate-400">020720041.xyz</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map((item) => {
            const active = pathname === item.href;
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition',
                  active
                    ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                    : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
                )}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="space-y-3 border-t border-slate-800/80 p-4">
          <Link
            href="/transactions?new=1"
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
          >
            <Plus className="h-3.5 w-3.5" />
            Dodaj operację
          </Link>

          <button
            type="button"
            onClick={handleSync}
            disabled={syncing}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800/70 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-60"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', syncing && 'animate-spin')} />
            {syncing ? 'Pobieranie notowań…' : 'Odśwież notowania'}
          </button>

          {syncMsg && (
            <p className="rounded-lg bg-slate-950/70 px-2.5 py-1.5 text-[11px] text-slate-300">
              {syncMsg}
            </p>
          )}

          {userEmail && (
            <div className="flex items-center justify-between gap-2 pt-1 text-xs text-slate-400">
              <span className="truncate" title={userEmail}>
                {userEmail}
              </span>
              <button
                type="button"
                onClick={handleSignOut}
                title="Wyloguj"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-300"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile Top Bar */}
        <header className="flex h-14 items-center justify-between border-b border-slate-800/80 bg-slate-900/60 px-4 lg:hidden">
          <Link href="/" className="flex items-center gap-2.5">
            <BarChart3 className="h-5 w-5 text-emerald-400" />
            <span className="text-sm font-semibold text-white">Portfel Inwestycje</span>
          </Link>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSync}
              disabled={syncing}
              className="rounded-lg border border-slate-700 bg-slate-800 p-2 text-slate-200"
              title="Odśwież notowania"
            >
              <RefreshCw className={cn('h-4 w-4', syncing && 'animate-spin')} />
            </button>
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="rounded-lg border border-slate-700 bg-slate-800 p-2 text-slate-200"
              aria-label="Menu"
            >
              {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {mobileOpen && (
          <nav className="border-b border-slate-800 bg-slate-900 p-3 lg:hidden">
            <div className="grid grid-cols-2 gap-2">
              {NAV_ITEMS.map((item) => {
                const active = pathname === item.href;
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    className={cn(
                      'flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium',
                      active
                        ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                        : 'bg-slate-800/60 text-slate-300'
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </Link>
                );
              })}
              <Link
                href="/transactions?new=1"
                onClick={() => setMobileOpen(false)}
                className="col-span-2 flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950"
              >
                <Plus className="h-4 w-4" />
                Dodaj operację
              </Link>
            </div>
            {userEmail && (
              <div className="mt-3 flex items-center justify-between border-t border-slate-800 pt-2 text-xs text-slate-400">
                <span className="truncate">{userEmail}</span>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="flex items-center gap-1 text-rose-300"
                >
                  <LogOut className="h-3.5 w-3.5" /> Wyloguj
                </button>
              </div>
            )}
          </nav>
        )}

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
