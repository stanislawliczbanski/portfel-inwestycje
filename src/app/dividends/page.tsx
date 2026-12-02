import { AppShell } from '@/components/layout/app-shell';
import { SetupNotice } from '@/components/layout/setup-notice';
import { DividendsClient } from '@/components/dividends/dividends-client';
import { loadUserWorkspace } from '@/lib/data/portfolio-loader';

export const dynamic = 'force-dynamic';

export default async function DividendsPage() {
  const workspace = await loadUserWorkspace();

  return (
    <AppShell userEmail={workspace.userEmail}>
      {!workspace.configured ? <SetupNotice /> : <DividendsClient workspace={workspace} />}
    </AppShell>
  );
}
