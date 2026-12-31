'use client';

import { AlertCircle, ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiClientError, apiRequest, setActiveProjectCookie } from '@/lib/api-client';
import type { AuthSessionResponse } from '@/lib/types';

export default function RegisterPage() {
  const router = useRouter();
  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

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
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Unable to create account right now. Please try again.');
      }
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
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{error}</span>
              </div>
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
