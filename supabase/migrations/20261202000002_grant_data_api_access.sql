-- Explicit Data API grants required for new Supabase projects (opt-in table exposure)
-- All tables already have RLS enabled with (select auth.uid()) = user_id policies.

grant usage on schema public to authenticated, service_role;

grant select, insert, update, delete on table
  public.accounts,
  public.instruments,
  public.import_batches,
  public.transactions,
  public.daily_prices,
  public.fx_rates,
  public.benchmark_prices,
  public.portfolio_daily_snapshots,
  public.allocation_targets
to authenticated, service_role;

grant execute on function public.set_updated_at() to authenticated, service_role;

notify pgrst, 'reload schema';
