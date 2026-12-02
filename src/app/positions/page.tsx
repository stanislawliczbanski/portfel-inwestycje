import { AppShell } from '@/components/layout/app-shell';
import { SetupNotice } from '@/components/layout/setup-notice';
import { PositionsClient } from '@/components/positions/positions-client';
import { loadUserWorkspace } from '@/lib/data/portfolio-loader';

export const dynamic = 'force-dynamic';

export default async function PositionsPage() {
  const workspace = await loadUserWorkspace();

  return (
    <AppShell userEmail={workspace.userEmail}>
      {!workspace.configured ? <SetupNotice /> : <PositionsClient workspace={workspace} />}
    </AppShell>
  );
}
