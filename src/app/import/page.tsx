import { AppShell } from '@/components/layout/app-shell';
import { SetupNotice } from '@/components/layout/setup-notice';
import { ImportClient } from '@/components/import/import-client';
import { loadUserWorkspace } from '@/lib/data/portfolio-loader';

export const dynamic = 'force-dynamic';

export default async function ImportPage() {
  const workspace = await loadUserWorkspace();

  return (
    <AppShell userEmail={workspace.userEmail}>
      {!workspace.configured ? <SetupNotice /> : <ImportClient workspace={workspace} />}
    </AppShell>
  );
}
