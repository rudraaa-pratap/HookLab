import { RegisterForm } from '@/components/auth/register-form';
import { getServerAuthConfig } from '@/lib/server-api';

export const dynamic = 'force-dynamic';

export default async function RegisterPage() {
  const { allowSignup } = await getServerAuthConfig();
  return <RegisterForm initialAllowSignup={allowSignup} />;
}
