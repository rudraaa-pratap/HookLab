'use client';

import {
  DEFAULT_RETENTION_BATCH_SIZE,
  DEFAULT_RETENTION_INTERVAL_MS,
  REDACTED_HEADER_KEYS,
} from '@hooklab/shared';
import { Check, CheckCircle2, Clock, LogOut, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { useDashboard } from '@/components/dashboard-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { ErrorBanner } from '@/components/ui/error-banner';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiRequest, setActiveProjectCookie } from '@/lib/api-client';
import { formatExactTime } from '@/lib/format';
import type { ProjectDto } from '@/lib/types';
import { cn } from '@/lib/utils';

const RETENTION_PRESETS = [7, 14, 30, 90] as const;

export function SettingsManager() {
  const router = useRouter();
  const { user, projects, activeProject, switchProject } = useDashboard();

  const [projectName, setProjectName] = React.useState(activeProject?.name ?? '');
  const [redactSensitiveHeaders, setRedactSensitiveHeaders] = React.useState(
    activeProject?.redactSensitiveHeaders ?? true,
  );
  const [retentionDays, setRetentionDays] = React.useState(
    String(activeProject?.retentionDays ?? 7),
  );
  const [savingProject, setSavingProject] = React.useState(false);
  const [projectError, setProjectError] = React.useState<unknown>(null);
  const [projectSaved, setProjectSaved] = React.useState(false);

  const [newProjectName, setNewProjectName] = React.useState('');
  const [creatingProject, setCreatingProject] = React.useState(false);
  const [createError, setCreateError] = React.useState<unknown>(null);

  const [signingOut, setSigningOut] = React.useState(false);

  React.useEffect(() => {
    if (!activeProject) {
      return;
    }
    setProjectName(activeProject.name);
    setRedactSensitiveHeaders(activeProject.redactSensitiveHeaders);
    setRetentionDays(String(activeProject.retentionDays));
    setProjectError(null);
    setProjectSaved(false);
  }, [activeProject]);

  const parsedRetention = Number(retentionDays);
  const isDirty =
    activeProject !== null &&
    (projectName.trim() !== activeProject.name ||
      redactSensitiveHeaders !== activeProject.redactSensitiveHeaders ||
      parsedRetention !== activeProject.retentionDays);

  const handleSaveProject = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeProject) {
      return;
    }

    setProjectError(null);
    setProjectSaved(false);

    const trimmedName = projectName.trim();
    if (!trimmedName || trimmedName.length > 80) {
      setProjectError('Project name must be between 1 and 80 characters.');
      return;
    }

    if (!Number.isInteger(parsedRetention) || parsedRetention < 1 || parsedRetention > 365) {
      setProjectError('Event retention must be a whole number between 1 and 365 days.');
      return;
    }

    setSavingProject(true);
    try {
      await apiRequest<{ ok: true; project: ProjectDto }>(`/api/v1/projects/${activeProject.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: trimmedName,
          redactSensitiveHeaders,
          retentionDays: parsedRetention,
        }),
      });
      setProjectSaved(true);
      router.refresh();
    } catch (err) {
      setProjectError(err);
    } finally {
      setSavingProject(false);
    }
  };

  const handleCreateProject = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCreateError(null);

    const trimmed = newProjectName.trim();
    if (!trimmed || trimmed.length > 80) {
      setCreateError('Project name must be between 1 and 80 characters.');
      return;
    }

    setCreatingProject(true);
    try {
      const data = await apiRequest<{ ok: true; project: ProjectDto }>('/api/v1/projects', {
        method: 'POST',
        body: JSON.stringify({ name: trimmed }),
      });
      setNewProjectName('');
      setActiveProjectCookie(data.project.id);
      router.refresh();
    } catch (err) {
      setCreateError(err);
    } finally {
      setCreatingProject(false);
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await apiRequest('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // Redirect even if session already expired.
    } finally {
      router.push('/login');
      router.refresh();
    }
  };

  return (
    <div className="animate-fade-in mx-auto max-w-3xl px-4 py-7 sm:px-8 sm:py-9">
      {/* Page Header */}
      <header className="border-b border-[var(--border)] pb-6">
        <h1 className="text-xl font-semibold tracking-tight text-[var(--fg)]">Settings</h1>
        <p className="mt-1 text-[13px] text-[var(--fg-muted)]">
          Configure privacy policies, event retention, project workspaces, and your session.
        </p>
      </header>

      <div className="divide-y divide-[var(--border)]">
        {/* Section 1: Active Project Configuration */}
        {activeProject ? (
          <section className="py-8">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold tracking-tight text-[var(--fg)]">
                  Project Configuration
                </h2>
                <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
                  Applies to{' '}
                  <span className="font-medium text-[var(--fg-secondary)]">
                    {activeProject.name}
                  </span>
                  .
                </p>
              </div>
              <Badge>{activeProject.name}</Badge>
            </div>

            <form onSubmit={handleSaveProject} className="space-y-6" noValidate>
              {projectError ? (
                <ErrorBanner
                  error={projectError}
                  fallbackMessage="Failed to save project settings."
                  onDismiss={() => setProjectError(null)}
                />
              ) : null}

              {projectSaved ? (
                <div className="flex items-center gap-2 rounded-md border border-[var(--accent-border)] bg-[var(--accent-muted)] px-3 py-2 text-xs text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>Project settings saved.</span>
                </div>
              ) : null}

              {/* Row: Project ID */}
              <div className="grid gap-3 sm:grid-cols-12 sm:items-center">
                <div className="sm:col-span-5">
                  <div className="text-[13px] font-medium text-[var(--fg)]">Project ID</div>
                  <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
                    Created {formatExactTime(activeProject.createdAt)}.
                  </p>
                </div>
                <div className="flex items-center gap-2 sm:col-span-7">
                  <code className="min-w-0 flex-1 truncate rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-2.5 py-2 font-mono text-xs text-[var(--fg-secondary)]">
                    {activeProject.id}
                  </code>
                  <CopyButton value={activeProject.id} label="Copy" />
                </div>
              </div>

              {/* Row: Project Name */}
              <div className="grid gap-3 sm:grid-cols-12 sm:items-center">
                <div className="sm:col-span-5">
                  <Label htmlFor="project-name" className="text-[13px] font-medium">
                    Workspace name
                  </Label>
                  <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
                    Displayed in the sidebar switcher and overview.
                  </p>
                </div>
                <div className="sm:col-span-7">
                  <Input
                    id="project-name"
                    maxLength={80}
                    value={projectName}
                    onChange={(event) => {
                      setProjectName(event.target.value);
                      setProjectSaved(false);
                    }}
                    disabled={savingProject}
                    className="h-9"
                    required
                  />
                </div>
              </div>

              {/* Row: Sensitive Header Redaction */}
              <div className="grid gap-3 pt-2 sm:grid-cols-12 sm:items-start">
                <div className="sm:col-span-5">
                  <Label htmlFor="redact-headers-toggle" className="text-[13px] font-medium">
                    Sensitive header redaction
                  </Label>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--fg-muted)]">
                    Masks credentials in the Event Inspector and cURL exports by default.
                  </p>
                </div>
                <div className="space-y-2.5 sm:col-span-7">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-xs font-medium text-[var(--fg-secondary)]">
                      {redactSensitiveHeaders
                        ? 'Enabled (recommended)'
                        : 'Disabled — reveal allowed'}
                    </span>
                    <button
                      id="redact-headers-toggle"
                      type="button"
                      role="switch"
                      aria-checked={redactSensitiveHeaders}
                      disabled={savingProject}
                      onClick={() => {
                        setRedactSensitiveHeaders((prev) => !prev);
                        setProjectSaved(false);
                      }}
                      className={cn(
                        'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 disabled:cursor-not-allowed disabled:opacity-50',
                        redactSensitiveHeaders
                          ? 'border-emerald-500/50 bg-emerald-500'
                          : 'border-[var(--border-strong)] bg-[var(--bg-muted)]',
                      )}
                    >
                      <span
                        className={cn(
                          'inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform',
                          redactSensitiveHeaders ? 'translate-x-[18px]' : 'translate-x-[2px]',
                        )}
                      />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {REDACTED_HEADER_KEYS.map((key) => (
                      <code
                        key={key}
                        className="rounded border border-[var(--border)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]"
                      >
                        {key}
                      </code>
                    ))}
                  </div>
                </div>
              </div>

              {/* Row: Retention */}
              <div className="grid gap-3 pt-2 sm:grid-cols-12 sm:items-start">
                <div className="sm:col-span-5">
                  <Label htmlFor="retention-days" className="text-[13px] font-medium">
                    Event retention window
                  </Label>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--fg-muted)]">
                    Events older than this threshold become eligible for cleanup (1–365 days).
                  </p>
                </div>
                <div className="space-y-3 sm:col-span-7">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] p-0.5">
                      {RETENTION_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          disabled={savingProject}
                          onClick={() => {
                            setRetentionDays(String(preset));
                            setProjectSaved(false);
                          }}
                          className={cn(
                            'rounded-md px-2.5 py-1 font-mono text-xs transition-colors',
                            parsedRetention === preset
                              ? 'bg-[var(--bg-subtle)] font-medium text-[var(--fg)]'
                              : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
                          )}
                        >
                          {preset}d
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Input
                        id="retention-days"
                        type="number"
                        min={1}
                        max={365}
                        value={retentionDays}
                        onChange={(event) => {
                          setRetentionDays(event.target.value);
                          setProjectSaved(false);
                        }}
                        disabled={savingProject}
                        className="w-20 font-mono text-xs"
                        required
                      />
                      <span className="text-xs text-[var(--fg-muted)]">days</span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2.5 text-[11px] leading-relaxed text-[var(--fg-muted)]">
                    <div className="flex items-center gap-1.5 font-medium text-[var(--fg-secondary)]">
                      <Clock className="h-3.5 w-3.5 text-emerald-400" />
                      <span>
                        Cleanup cadence: every {Math.round(DEFAULT_RETENTION_INTERVAL_MS / 60_000)}{' '}
                        minutes (default)
                      </span>
                    </div>
                    <p className="mt-1">
                      Advisory-locked background sweeps delete expired events in batches of{' '}
                      <code className="font-mono text-[var(--fg-secondary)]">
                        {DEFAULT_RETENTION_BATCH_SIZE.toLocaleString()}
                      </code>{' '}
                      rows, cascading to stored payloads and delivery attempts. Manual trigger:{' '}
                      <code className="font-mono text-[var(--fg-secondary)]">
                        pnpm --filter @hooklab/api retention:run
                      </code>
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                {isDirty ? (
                  <span className="text-xs text-[var(--fg-muted)]">Unsaved changes</span>
                ) : null}
                <Button type="submit" size="sm" disabled={savingProject || !isDirty}>
                  {savingProject ? 'Saving...' : 'Save Changes'}
                </Button>
              </div>
            </form>
          </section>
        ) : null}

        {/* Section 2: Projects */}
        <section id="projects" className="py-8">
          <div className="mb-5 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-[var(--fg)]">Workspaces</h2>
              <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
                Separate capture endpoints and retention policies across environments.
              </p>
            </div>
            <span className="font-mono text-xs text-[var(--fg-muted)] tabular-nums">
              {projects.length} {projects.length === 1 ? 'workspace' : 'workspaces'}
            </span>
          </div>

          <ul className="divide-y divide-[var(--border)] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
            {projects.map((project) => {
              const isActive = activeProject?.id === project.id;
              return (
                <li
                  key={project.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium text-[var(--fg)]">
                        {project.name}
                      </span>
                      {isActive ? (
                        <Badge variant="success">
                          <Check className="h-3 w-3" />
                          <span>Active</span>
                        </Badge>
                      ) : null}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-[var(--fg-muted)]">
                      <span title={project.id}>{project.id.slice(0, 8)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{project.retentionDays}d retention</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {project.redactSensitiveHeaders ? 'headers redacted' : 'headers unredacted'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CopyButton value={project.id} title="Copy project ID" variant="ghost" />
                    {!isActive ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => switchProject(project.id)}
                      >
                        Switch
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>

          <form onSubmit={handleCreateProject} className="mt-4 space-y-2.5" noValidate>
            {createError ? (
              <ErrorBanner
                error={createError}
                fallbackMessage="Failed to create project."
                onDismiss={() => setCreateError(null)}
              />
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="new-project-name"
                aria-label="New workspace name"
                placeholder="New workspace name (e.g. Staging Webhooks)"
                maxLength={80}
                value={newProjectName}
                onChange={(event) => setNewProjectName(event.target.value)}
                disabled={creatingProject}
                className="h-9 min-w-[220px] flex-1"
              />
              <Button type="submit" variant="outline" size="sm" disabled={creatingProject}>
                <Plus className="h-3.5 w-3.5" />
                <span>{creatingProject ? 'Creating...' : 'Create Workspace'}</span>
              </Button>
            </div>
          </form>
        </section>

        {/* Section 3: Account & Session */}
        <section className="py-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold tracking-tight text-[var(--fg)]">
                Account &amp; Session
              </h2>
              <div className="text-[13px] font-medium text-[var(--fg-secondary)]">
                {user.name ? `${user.name} · ` : ''}
                <span className="font-mono text-xs">{user.email}</span>
              </div>
              <div className="font-mono text-[11px] text-[var(--fg-muted)]">
                User ID {user.id} · Joined {formatExactTime(user.createdAt)}
              </div>
            </div>

            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={handleSignOut}
              disabled={signingOut}
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>{signingOut ? 'Signing out...' : 'Sign out'}</span>
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
}
