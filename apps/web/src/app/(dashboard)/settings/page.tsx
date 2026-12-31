import { SettingsManager } from '@/components/settings/settings-manager';
import { getServerAuthContext } from '@/lib/server-api';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const auth = await getServerAuthContext();
  if (auth.status !== 'authenticated') {
    return null;
  }

  return <SettingsManager />;
}
