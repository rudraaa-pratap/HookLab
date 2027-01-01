'use client';

import { ArrowRight, Lock } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ErrorBanner } from '@/components/ui/error-banner';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiClientError, apiRequest, setActiveProjectCookie } from '@/lib/api-client';
import type { AuthSessionResponse } from '@/lib/types';

interface RegisterFormProps {
  initialAllowSignup: boolean;
}

export function RegisterForm({ initialAllowSignup }: RegisterFormProps) {
  const router = useRouter();
  const [allowSignup, setAllowSignup] = React.useState(initialAllowSignup);
  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [error, setError] = React.useState<unknown>(null);
  const [submitting, setSubmitting] = React.useState(false);

  if (!allowSignup) {
    return (
      <div className="space-y-6">
        <div className="space-y-1.5 text-center">
          <h1 className="text-xl font-semibold tracking-tight text-[var(--fg)]">
            Public signup is disabled
          </h1>
          <p className="text-[13px] text-[var(--fg-muted)]">
            This HookLab instance does not allow self-service account registration.
          </p>
        </div>

        <Card className="border-[var(--border-strong)]">
          <CardContent className="space-y-4 p-5">
            <div className="flex items-start gap-2.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-300">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-1 leading-relaxed">
                <p className="font-medium">Registration locked by administrator</p>
                <p className="text-[11px] opacity-90">
                  Set <code className="font-mono">ALLOW_SIGNUP=true</code> in the API environment if
                  you need to register a new workspace user, or sign in with an existing account.
                </p>
              </div>
            </div>

            <Button asChild className="w-full">
              <Link href="/login">
                <span>Go to Sign In</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    const trimmedName = name.trim();

    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }

    if (password.length > 128) {
      setError('Password must be 128 characters or fewer.');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const data = await apiRequest<AuthSessionResponse>('/api/v1/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          email: trimmedEmail,
          password,
          ...(trimmedName.length > 0 ? { name: trimmedName } : {}),
        }),
      });
      if (data.projects[0]) {
        setActiveProjectCookie(data.projects[0].id);
      }
      router.push('/overview');
      router.refresh();
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 403) {
        setAllowSignup(false);
        setSubmitting(false);
        return;
      }
      setError(err);
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1.5 text-center">
        <h1 className="text-xl font-semibold tracking-tight text-[var(--fg)]">
          Create your workspace
        </h1>
        <p className="text-[13px] text-[var(--fg-muted)]">
          Sets up your account with a default project ready for capture endpoints.
        </p>
      </div>

      <Card className="border-[var(--border-strong)]">
        <CardContent className="p-5">
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {error ? (
              <ErrorBanner
                error={error}
                fallbackMessage="Unable to create account right now. Please try again."
                onDismiss={() => setError(null)}
              />
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="register-name">Name (optional)</Label>
              <Input
                id="register-name"
                type="text"
                autoComplete="name"
                placeholder="Alex Rivera"
                maxLength={100}
                value={name}
                onChange={(event) => setName(event.target.value)}
                disabled={submitting}
                className="h-9"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="register-email">Email</Label>
              <Input
                id="register-email"
                type="email"
                autoComplete="email"
                placeholder="dev@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                disabled={submitting}
                className="h-9"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="register-password">Password</Label>
              <Input
                id="register-password"
                type="password"
                autoComplete="new-password"
                placeholder="Minimum 8 characters"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={submitting}
                className="h-9"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="register-confirm-password">Confirm password</Label>
              <Input
                id="register-confirm-password"
                type="password"
                autoComplete="new-password"
                placeholder="Repeat password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                disabled={submitting}
                className="h-9"
                required
              />
            </div>

            <Button type="submit" className="w-full" disabled={submitting}>
              <span>{submitting ? 'Creating account...' : 'Create account'}</span>
              {!submitting ? <ArrowRight className="h-3.5 w-3.5" /> : null}
            </Button>
          </form>
        </CardContent>
      </Card>

      <p className="text-center text-xs text-[var(--fg-muted)]">
        Already have an account?{' '}
        <Link href="/login" className="font-medium text-emerald-400 hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}
