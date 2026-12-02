import { AppShell } from '@/components/layout/app-shell';
import { SetupNotice } from '@/components/layout/setup-notice';
import { SettingsClient } from '@/components/settings/settings-client';
import { loadUserWorkspace } from '@/lib/data/portfolio-loader';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const workspace = await loadUserWorkspace();

  return (
    <AppShell userEmail={workspace.userEmail}>
      {!workspace.configured ? <SetupNotice /> : <SettingsClient workspace={workspace} />}
    </AppShell>
  );
}
