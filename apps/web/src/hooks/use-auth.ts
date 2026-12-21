'use client';

import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { authApi } from '@/lib/api';
import { SESSION_HINT, sessionHint, isAuthPath } from '@/lib/features/identity/auth';
import { authKeys } from '@/lib/query-keys';

function subscribe(notify: () => void) {
  window.addEventListener(SESSION_HINT, notify);
  return () => window.removeEventListener(SESSION_HINT, notify);
}

export function useAuth() {
  const hint = useSyncExternalStore(subscribe, sessionHint, () => undefined);
  const isTokenReady = hint !== undefined;
  const enabled = isTokenReady && hint !== 'signed-out' &&
    (hint === 'active' || !isAuthPath(window.location.pathname));
  const query = useQuery({
    queryKey: authKeys.me(),
    queryFn: authApi.me,
    enabled,
    retry: false,
  });
  const isAuthenticated = enabled && !!query.data?.user;
  const isAuthResolved =
    isTokenReady && (!enabled || isAuthenticated || query.isError);

  return {
    user: query.data?.user,
    workspace: query.data?.workspace,
    isTokenReady,
    isAuthResolved,
    isLoading: !isAuthResolved,
    isAuthenticated,
    error: query.error,
  };
}
