'use client';

import { useRouter } from 'next/navigation';
import * as React from 'react';
import { setActiveProjectCookie } from '@/lib/api-client';
import type { ProjectDto, UserDto } from '@/lib/types';

interface DashboardContextValue {
  user: UserDto;
  projects: ProjectDto[];
  activeProject: ProjectDto | null;
  switchProject: (projectId: string) => void;
}

const DashboardContext = React.createContext<DashboardContextValue | null>(null);

export function DashboardProvider({
  user,
  projects,
  activeProject,
  children,
}: {
  user: UserDto;
  projects: ProjectDto[];
  activeProject: ProjectDto | null;
  children: React.ReactNode;
}) {
  const router = useRouter();

  const switchProject = React.useCallback(
    (projectId: string) => {
      setActiveProjectCookie(projectId);
      router.refresh();
    },
    [router],
  );

  const value = React.useMemo(
    () => ({
      user,
      projects,
      activeProject,
      switchProject,
    }),
    [user, projects, activeProject, switchProject],
  );

  return <DashboardContext.Provider value={value}>{children}</DashboardContext.Provider>;
}

export function useDashboard(): DashboardContextValue {
  const ctx = React.useContext(DashboardContext);
  if (!ctx) {
    throw new Error('useDashboard must be used within a DashboardProvider');
  }
  return ctx;
}
