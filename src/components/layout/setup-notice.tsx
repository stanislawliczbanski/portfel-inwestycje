import { Database, ShieldAlert } from 'lucide-react';

export function SetupNotice() {
  return (
    <div className="mx-auto my-12 max-w-2xl rounded-2xl border border-amber-500/30 bg-slate-900/80 p-8 shadow-xl">
      <div className="flex items-start gap-4">
        <div className="rounded-xl bg-amber-500/15 p-3 text-amber-400">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <div className="space-y-3">
          <h1 className="text-xl font-semibold text-white">
            Wymagana konfiguracja połączenia z Supabase
          </h1>
          <p className="text-sm leading-relaxed text-slate-300">
            Aplikacja jest gotowa do uruchomienia, ale nie wykryto jeszcze zmiennych{' '}
            <code className="rounded bg-slate-800 px-1.5 py-0.5 text-amber-300">
              NEXT_PUBLIC_SUPABASE_URL
            </code>{' '}
            oraz{' '}
            <code className="rounded bg-slate-800 px-1.5 py-0.5 text-amber-300">
              NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
            </code>{' '}
            w pliku <code className="rounded bg-slate-800 px-1.5 py-0.5">.env.local</code> (lub w
            ustawieniach Vercel).
          </p>
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs text-slate-300">
            <div className="mb-2 flex items-center gap-2 font-medium text-slate-200">
              <Database className="h-4 w-4 text-emerald-400" />
              Szybka checklista uruchomienia:
            </div>
            <ol className="list-inside list-decimal space-y-1.5 text-slate-400">
              <li>Utwórz projekt w Supabase i uruchom migrację z katalogu supabase/migrations/.</li>
              <li>Skopiuj .env.example do .env.local i wklej URL oraz klucze projektu.</li>
              <li>W Supabase Auth utwórz swoje konto użytkownika (publiczna rejestracja wyłączona).</li>
              <li>Uruchom aplikację i wgraj pełny plik .zip z XTB w zakładce Import XTB.</li>
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}
