import { LoginForm } from '@/components/auth/login-form';
import { getServerAuthConfig } from '@/lib/server-api';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const { allowSignup } = await getServerAuthConfig();
  return <LoginForm allowSignup={allowSignup} />;
}
