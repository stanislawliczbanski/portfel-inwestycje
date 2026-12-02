-- Initial schema for Portfel Inwestycje (MyFund clone)
-- All tables live in public with RLS enabled and explicit TO authenticated policies.

create extension if not exists pgcrypto;

-- 1. Accounts (e.g. XTB USD, XTB PLN, XTB IKE PLN, or manual accounts)
create table if not exists public.accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  broker text not null default 'xtb',
  external_account_id text not null,
  name text not null,
  currency text not null,
  tax_wrapper text not null default 'standard' check (tax_wrapper in ('standard', 'ike', 'ikze')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, broker, external_account_id)
);

create index if not exists accounts_user_id_idx on public.accounts (user_id);

-- 2. Instruments dictionary (stocks, ETFs, ETNs, bonds, CFDs, manual assets)
create table if not exists public.instruments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  broker_ticker text not null,
  name text not null,
  category text not null default 'stock' check (category in ('stock', 'etf', 'etn', 'bond', 'cfd', 'cash', 'other')),
  currency text not null default 'PLN',
  quote_provider text not null default 'yahoo' check (quote_provider in ('yahoo', 'stooq', 'xtb_snapshot', 'manual')),
  provider_symbol text,
  price_multiplier numeric(18, 8) not null default 1,
  sector text,
  country text,
  last_known_price numeric(18, 8),
  last_known_price_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, broker_ticker)
);

create index if not exists instruments_user_id_idx on public.instruments (user_id);

-- 3. Import batches (audit & rollback support)
create table if not exists public.import_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  file_name text not null,
  storage_path text,
  file_sha256 text not null,
  status text not null default 'committed' check (status in ('committed', 'rolled_back')),
  accounts_count integer not null default 0,
  rows_inserted integer not null default 0,
  rows_skipped integer not null default 0,
  reconciliation jsonb,
  created_at timestamptz not null default now()
);

create index if not exists import_batches_user_id_idx on public.import_batches (user_id, created_at desc);

-- 4. Event-sourced ledger of all transactions
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  import_batch_id uuid references public.import_batches(id) on delete set null,
  instrument_id uuid references public.instruments(id) on delete set null,
  external_id text not null,
  position_id text,
  executed_at timestamptz not null,
  type text not null check (
    type in (
      'buy',
      'sell',
      'spinoff',
      'dividend',
      'dividend_foreign_pl',
      'withholding_tax',
      'deposit',
      'withdrawal',
      'ike_deposit',
      'transfer',
      'free_funds_interest',
      'free_funds_interest_tax',
      'cfd_close',
      'cfd_swap',
      'fee',
      'correction'
    )
  ),
  product text,
  quantity numeric(18, 8),
  unit_price numeric(18, 8),
  amount numeric(18, 6) not null,
  currency text not null,
  fx_rate numeric(18, 8),
  counterparty_account_ext text,
  comment text,
  raw_payload jsonb,
  created_at timestamptz not null default now(),
  unique (account_id, external_id)
);

create index if not exists transactions_user_id_executed_idx on public.transactions (user_id, executed_at);
create index if not exists transactions_account_executed_idx on public.transactions (account_id, executed_at);
create index if not exists transactions_import_batch_idx on public.transactions (import_batch_id);
create index if not exists transactions_instrument_idx on public.transactions (instrument_id);

-- 5. Daily EOD market prices cache
create table if not exists public.daily_prices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  instrument_id uuid not null references public.instruments(id) on delete cascade,
  price_date date not null,
  close_price numeric(18, 8) not null,
  currency text not null,
  source text not null,
  created_at timestamptz not null default now(),
  unique (instrument_id, price_date)
);

create index if not exists daily_prices_user_id_idx on public.daily_prices (user_id);
create index if not exists daily_prices_instrument_date_idx on public.daily_prices (instrument_id, price_date desc);

-- 6. Historical and daily NBP FX rates
create table if not exists public.fx_rates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  rate_date date not null,
  currency text not null,
  rate_to_pln numeric(18, 8) not null,
  source text not null default 'nbp',
  created_at timestamptz not null default now(),
  unique (user_id, currency, rate_date)
);

create index if not exists fx_rates_user_currency_date_idx on public.fx_rates (user_id, currency, rate_date desc);

-- 7. Market benchmarks (e.g. ^GSPC, WIG20, ISAC.L)
create table if not exists public.benchmark_prices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null,
  price_date date not null,
  close_price numeric(18, 8) not null,
  currency text not null,
  source text not null,
  created_at timestamptz not null default now(),
  unique (user_id, symbol, price_date)
);

create index if not exists benchmark_prices_user_symbol_date_idx on public.benchmark_prices (user_id, symbol, price_date desc);

-- 8. Materialized daily portfolio snapshots (per scope: 'ALL' or account uuid)
create table if not exists public.portfolio_daily_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  scope_key text not null,
  snapshot_date date not null,
  total_value_pln numeric(18, 4) not null,
  invested_value_pln numeric(18, 4) not null,
  cash_pln numeric(18, 4) not null,
  net_deposits_pln numeric(18, 4) not null,
  realized_pnl_pln numeric(18, 4) not null,
  unrealized_pnl_pln numeric(18, 4) not null,
  dividends_pln numeric(18, 4) not null,
  twr_index numeric(18, 8) not null,
  created_at timestamptz not null default now(),
  unique (user_id, scope_key, snapshot_date)
);

create index if not exists portfolio_snapshots_lookup_idx on public.portfolio_daily_snapshots (user_id, scope_key, snapshot_date);

-- 9. Allocation targets for rebalancing
create table if not exists public.allocation_targets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  target_type text not null check (target_type in ('category', 'instrument', 'currency', 'account')),
  target_key text not null,
  target_pct numeric(7, 4) not null,
  created_at timestamptz not null default now(),
  unique (user_id, target_type, target_key)
);

create index if not exists allocation_targets_user_id_idx on public.allocation_targets (user_id);

-- Updated_at trigger helper (SECURITY INVOKER, explicit empty search_path)
create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists accounts_set_updated_at on public.accounts;
create trigger accounts_set_updated_at
  before update on public.accounts
  for each row execute function public.set_updated_at();

drop trigger if exists instruments_set_updated_at on public.instruments;
create trigger instruments_set_updated_at
  before update on public.instruments
  for each row execute function public.set_updated_at();

-- Enable RLS on all public tables
alter table public.accounts enable row level security;
alter table public.instruments enable row level security;
alter table public.import_batches enable row level security;
alter table public.transactions enable row level security;
alter table public.daily_prices enable row level security;
alter table public.fx_rates enable row level security;
alter table public.benchmark_prices enable row level security;
alter table public.portfolio_daily_snapshots enable row level security;
alter table public.allocation_targets enable row level security;

-- RLS policies: accounts
create policy "accounts_select_own" on public.accounts for select to authenticated using ((select auth.uid()) = user_id);
create policy "accounts_insert_own" on public.accounts for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "accounts_update_own" on public.accounts for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "accounts_delete_own" on public.accounts for delete to authenticated using ((select auth.uid()) = user_id);

-- RLS policies: instruments
create policy "instruments_select_own" on public.instruments for select to authenticated using ((select auth.uid()) = user_id);
create policy "instruments_insert_own" on public.instruments for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "instruments_update_own" on public.instruments for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "instruments_delete_own" on public.instruments for delete to authenticated using ((select auth.uid()) = user_id);

-- RLS policies: import_batches
create policy "import_batches_select_own" on public.import_batches for select to authenticated using ((select auth.uid()) = user_id);
create policy "import_batches_insert_own" on public.import_batches for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "import_batches_update_own" on public.import_batches for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "import_batches_delete_own" on public.import_batches for delete to authenticated using ((select auth.uid()) = user_id);

-- RLS policies: transactions
create policy "transactions_select_own" on public.transactions for select to authenticated using ((select auth.uid()) = user_id);
create policy "transactions_insert_own" on public.transactions for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "transactions_update_own" on public.transactions for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "transactions_delete_own" on public.transactions for delete to authenticated using ((select auth.uid()) = user_id);

-- RLS policies: daily_prices
create policy "daily_prices_select_own" on public.daily_prices for select to authenticated using ((select auth.uid()) = user_id);
create policy "daily_prices_insert_own" on public.daily_prices for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "daily_prices_update_own" on public.daily_prices for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "daily_prices_delete_own" on public.daily_prices for delete to authenticated using ((select auth.uid()) = user_id);

-- RLS policies: fx_rates
create policy "fx_rates_select_own" on public.fx_rates for select to authenticated using ((select auth.uid()) = user_id);
create policy "fx_rates_insert_own" on public.fx_rates for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "fx_rates_update_own" on public.fx_rates for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "fx_rates_delete_own" on public.fx_rates for delete to authenticated using ((select auth.uid()) = user_id);

-- RLS policies: benchmark_prices
create policy "benchmark_prices_select_own" on public.benchmark_prices for select to authenticated using ((select auth.uid()) = user_id);
create policy "benchmark_prices_insert_own" on public.benchmark_prices for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "benchmark_prices_update_own" on public.benchmark_prices for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "benchmark_prices_delete_own" on public.benchmark_prices for delete to authenticated using ((select auth.uid()) = user_id);

-- RLS policies: portfolio_daily_snapshots
create policy "snapshots_select_own" on public.portfolio_daily_snapshots for select to authenticated using ((select auth.uid()) = user_id);
create policy "snapshots_insert_own" on public.portfolio_daily_snapshots for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "snapshots_update_own" on public.portfolio_daily_snapshots for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "snapshots_delete_own" on public.portfolio_daily_snapshots for delete to authenticated using ((select auth.uid()) = user_id);

-- RLS policies: allocation_targets
create policy "allocation_targets_select_own" on public.allocation_targets for select to authenticated using ((select auth.uid()) = user_id);
create policy "allocation_targets_insert_own" on public.allocation_targets for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "allocation_targets_update_own" on public.allocation_targets for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "allocation_targets_delete_own" on public.allocation_targets for delete to authenticated using ((select auth.uid()) = user_id);

-- Private storage bucket for uploaded XTB exports
insert into storage.buckets (id, name, public)
values ('imports', 'imports', false)
on conflict (id) do nothing;

create policy "imports_bucket_select"
  on storage.objects for select to authenticated
  using (bucket_id = 'imports' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "imports_bucket_insert"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'imports' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "imports_bucket_update"
  on storage.objects for update to authenticated
  using (bucket_id = 'imports' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'imports' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "imports_bucket_delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'imports' and (storage.foldername(name))[1] = (select auth.uid())::text);
