import { AppShell } from '@/components/layout/app-shell';
import { SetupNotice } from '@/components/layout/setup-notice';
import { BalanceClient } from '@/components/balance/balance-client';
import { loadUserWorkspace } from '@/lib/data/portfolio-loader';

export const dynamic = 'force-dynamic';

export default async function BalancePage() {
  const workspace = await loadUserWorkspace();

  return (
    <AppShell userEmail={workspace.userEmail}>
      {!workspace.configured ? <SetupNotice /> : <BalanceClient workspace={workspace} />}
    </AppShell>
  );
}
