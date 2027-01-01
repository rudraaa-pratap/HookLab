import { SESSION_COOKIE_NAME } from '@hooklab/shared';
import { cookies } from 'next/headers';
import { getWebEnv } from '@/lib/env';
import type { AuthSessionResponse, ProjectDto, UserDto } from '@/lib/types';

export const PROJECT_COOKIE_NAME = 'hooklab_project_id';

export type ServerAuthResult =
  | {
      status: 'authenticated';
      user: UserDto;
      projects: ProjectDto[];
      activeProject: ProjectDto | null;
      allowSignup: boolean;
      cookieHeader: string;
    }
  | {
      status: 'unauthenticated';
    }
  | {
      status: 'error';
      message: string;
    };

export async function getServerAuthContext(): Promise<ServerAuthResult> {
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;

  if (!sessionToken) {
    return { status: 'unauthenticated' };
  }

  const cookieHeader = `${SESSION_COOKIE_NAME}=${sessionToken}`;
  const { API_INTERNAL_URL } = getWebEnv();

  try {
    const res = await fetch(`${API_INTERNAL_URL}/api/v1/auth/me`, {
      headers: {
        cookie: cookieHeader,
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    });

    if (res.status === 401) {
      return { status: 'unauthenticated' };
    }

    if (!res.ok) {
      return {
        status: 'error',
        message: `Authentication service returned status ${res.status}.`,
      };
    }

    const data = (await res.json()) as AuthSessionResponse;
    const requestedProjectId = cookieStore.get(PROJECT_COOKIE_NAME)?.value;
    const activeProject =
      data.projects.find((project) => project.id === requestedProjectId) ??
      data.projects[0] ??
      null;

    return {
      status: 'authenticated',
      user: data.user,
      projects: data.projects,
      activeProject,
      allowSignup: data.allowSignup,
      cookieHeader,
    };
  } catch {
    return {
      status: 'error',
      message: 'Unable to reach the HookLab API service.',
    };
  }
}

export async function getServerAuthConfig(): Promise<{ allowSignup: boolean }> {
  const { API_INTERNAL_URL } = getWebEnv();
  try {
    const res = await fetch(`${API_INTERNAL_URL}/api/v1/auth/config`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) {
      return { allowSignup: true };
    }
    const data = (await res.json()) as { ok?: boolean; allowSignup?: boolean };
    return {
      allowSignup: typeof data.allowSignup === 'boolean' ? data.allowSignup : true,
    };
  } catch {
    return { allowSignup: true };
  }
}

export async function serverApiFetch<T>(path: string, cookieHeader: string): Promise<T | null> {
  const { API_INTERNAL_URL } = getWebEnv();
  try {
    const res = await fetch(`${API_INTERNAL_URL}${path}`, {
      headers: {
        cookie: cookieHeader,
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      return null;
    }

    return (await res.json()) as T;
  } catch {
    return null;
  }
}
