'use client';

import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ErrorBanner } from '@/components/ui/error-banner';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiRequest, setActiveProjectCookie } from '@/lib/api-client';
import type { AuthSessionResponse } from '@/lib/types';

interface LoginFormProps {
  allowSignup: boolean;
}

export function LoginForm({ allowSignup }: LoginFormProps) {
  const router = useRouter();
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState<unknown>(null);
  const [submitting, setSubmitting] = React.useState(false);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError('Please enter your email and password.');
      return;
    }

    setSubmitting(true);
    try {
      const data = await apiRequest<AuthSessionResponse>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: trimmedEmail,
          password,
        }),
      });
      if (data.projects[0]) {
        setActiveProjectCookie(data.projects[0].id);
      }
      router.push('/overview');
      router.refresh();
    } catch (err) {
      setError(err);
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1.5 text-center">
        <h1 className="text-xl font-semibold tracking-tight text-[var(--fg)]">
          Sign in to HookLab
        </h1>
        <p className="text-[13px] text-[var(--fg-muted)]">
          Inspect live webhooks, headers, and payloads across your projects.
        </p>
      </div>

      <Card className="border-[var(--border-strong)]">
        <CardContent className="p-5">
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {error ? (
              <ErrorBanner
                error={error}
                fallbackMessage="Unable to sign in right now. Please try again."
                onDismiss={() => setError(null)}
              />
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="login-email">Email</Label>
              <Input
                id="login-email"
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
              <Label htmlFor="login-password">Password</Label>
              <Input
                id="login-password"
                type="password"
                autoComplete="current-password"
                placeholder="••••••••"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={submitting}
                className="h-9"
                required
              />
            </div>

            <Button type="submit" className="w-full" disabled={submitting}>
              <span>{submitting ? 'Signing in...' : 'Sign in'}</span>
              {!submitting ? <ArrowRight className="h-3.5 w-3.5" /> : null}
            </Button>
          </form>
        </CardContent>
      </Card>

      {allowSignup ? (
        <p className="text-center text-xs text-[var(--fg-muted)]">
          New to this workspace?{' '}
          <Link href="/register" className="font-medium text-emerald-400 hover:underline">
            Create an account
          </Link>
        </p>
      ) : (
        <p className="text-center font-mono text-[11px] text-[var(--fg-muted)]">
          Public registration is disabled on this instance.
        </p>
      )}
    </div>
  );
}
