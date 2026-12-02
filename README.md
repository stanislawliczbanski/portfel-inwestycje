# Portfel Inwestycje (`020720041.xyz`)

Prywatna aplikacja do śledzenia portfela inwestycyjnego (alternatywa dla MyFund), zoptymalizowana pod eksporty z **XTB** (`.zip`, `.xlsx`, `.csv`), konta **PLN / USD / IKE**, wycenę w **PLN**, dywidendy oraz estymację **PIT-38**.

## Główne funkcje

- **Import XTB 1 kliknięciem (`.zip` / `.xlsx` / `.csv`):**
  - Automatyczne rozpakowanie wszystkich subkont z jednego archiwum XTB (`PLN`, `USD`, `IKE`).
  - Tryb podglądu (*Dry-run*) przed zapisem oraz pełna deduplikacja po `ID` operacji.
  - Automatyczne wykrywanie spin-offów (np. `CRQ.PL`, `S2B.PL`) i weryfikacja 100% zgodności salda gotówki oraz otwartych pozycji z XTB.
  - Historia importów z możliwością bezpiecznego cofnięcia (*Rollback*).
- **Silnik finansowy FIFO:**
  - Kolejka FIFO dla akcji zwykłych i ułamkowych, z rozbiciem zysku na **efekt cenowy** i **efekt walutowy (FX)**.
  - Konsolidacja całego portfela z automatycznym wykluczeniem transferów wewnętrznych (`Transfer`, `IKE deposit`) ze stóp zwrotu.
  - **TWR** (krzywa kapitału vs **S&P 500**, **WIG20**, **MSCI ACWI**) oraz **XIRR**.
- **Dywidendy, odsetki i rebalancing:**
  - Kalendarz miesięczny/roczny dywidend brutto/netto, pobranego WHT, odsetek od wolnych środków i *Yield on Cost*.
  - Kalkulator rebalancingu dla nowych wpłat oraz obsługa aktywów ręcznych (np. obligacje EDO/COI).
- **Szacunek PIT-38:**
  - Kalkulacja zysków z wykorzystaniem historycznych kursów **NBP Tabela A (D-1)** — konta oznaczone jako **IKE/IKZE** są automatycznie pomijane.
- **Automatyzacja (Vercel Schedules):**
  - Prywatna funkcja harmonogramu codziennie po zamknięciu sesji w USA pobiera kursy NBP oraz notowania Yahoo Finance / Stooq i przelicza dzienne snapshoty.

---

## Uruchomienie lokalne

1. Zainstaluj zależności:
   ```bash
   npm install
   ```
2. Skopiuj plik `.env.example` do `.env.local` i uzupełnij dane projektu Supabase:
   ```env
   NEXT_PUBLIC_SUPABASE_URL=...
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=...
   SUPABASE_SECRET_KEY=...
   NEXT_PUBLIC_SITE_URL=http://localhost:3000
   ```
3. Uruchom serwer deweloperski:
   ```bash
   npm run dev
   ```

---

## Konfiguracja Supabase

1. Utwórz projekt w regionie `eu-central-1` (Frankfurt).
2. W **SQL Editor** uruchom migrację z pliku `supabase/migrations/20261202000001_initial_schema.sql` (albo przez `supabase db push`).
3. W **Authentication → Sign In / Providers → Email**:
   - Wyłącz publiczną rejestrację (**Allow new users to sign up = OFF**),
   - Dodaj ręcznie wyłącznie własne konto użytkownika w zakładce **Users**.
4. W **Authentication → URL Configuration**:
   - **Site URL:** `https://020720041.xyz`
   - **Redirect URLs:** `https://020720041.xyz/**`, `http://localhost:3000/**`

---

## Deploy przez GitHub i podpięcie domeny `020720041.xyz`

1. Wypchnij kod do prywatnego repozytorium na GitHubie (katalog `Przykładowe_pliki/` oraz `.env.local` są wykluczone przez `.gitignore`).
2. Zaimportuj repozytorium w **Vercel** i ustaw zmienne środowiskowe:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SECRET_KEY`
   - `NEXT_PUBLIC_SITE_URL=https://020720041.xyz`
3. W **Vercel → Project Settings → Domains** dodaj `020720041.xyz` oraz `www.020720041.xyz`.
4. U rejestratora domeny ustaw rekordy DNS wskazane przez Vercel (zwykle `A @ -> 76.76.21.21` lub wskazany przez Vercel adres Anycast oraz `CNAME www -> cname.vercel-dns.com`). Jeśli korzystasz z DNS Cloudflare, wyłącz pomarańczową chmurkę (*DNS only*), aby Vercel automatycznie wystawił i odnawiał certyfikat SSL.
