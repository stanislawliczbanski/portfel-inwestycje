import { AppShell } from '@/components/layout/app-shell';
import { SetupNotice } from '@/components/layout/setup-notice';
import { TransactionsClient } from '@/components/transactions/transactions-client';
import { loadUserWorkspace } from '@/lib/data/portfolio-loader';

export const dynamic = 'force-dynamic';

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string }>;
}) {
  const [workspace, sp] = await Promise.all([loadUserWorkspace(), searchParams]);

  return (
    <AppShell userEmail={workspace.userEmail}>
      {!workspace.configured ? (
        <SetupNotice />
      ) : (
        <TransactionsClient workspace={workspace} initialOpenModal={sp.new === '1'} />
      )}
    </AppShell>
  );
}
