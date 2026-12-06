"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { accountApi } from "@/lib/api";
import {
  AUTH_TOKEN_CHANGED_EVENT,
  getAccessToken,
  getAccessTokenSubject,
} from "@/lib/features/identity/auth";
import { withFreshApiReads, type ApiRequestScope } from "@/lib/http/api-client";
import { accountKeys } from "@/lib/query-keys";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";

function subscribeToBrowserScope(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(AUTH_TOKEN_CHANGED_EVENT, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(AUTH_TOKEN_CHANGED_EVENT, listener);
  };
}

function scopeKey(workspaceId: string, actorId: string | null) {
  return JSON.stringify([workspaceId, actorId]);
}

function browserScope() {
  return scopeKey(
    selectedWorkspaceDraftScope(),
    getAccessTokenSubject(getAccessToken()),
  );
}

export function useCrossPromotionDirectScope(): ApiRequestScope | null {
  const workspaceId = useAppShellWorkspace()?.workspaceId;
  const browserScopeKey = useSyncExternalStore(
    subscribeToBrowserScope,
    browserScope,
    () => null,
  );
  const { data: account, refetch } = useQuery({
    queryKey: accountKeys.shell(),
    queryFn: accountApi.shell,
    enabled: false,
    retry: false,
  });
  const [browserWorkspaceId, browserActorId] = browserScopeKey
    ? (JSON.parse(browserScopeKey) as [string, string | null])
    : [];
  const shellActorId = account?.id;
  useEffect(() => {
    if (
      !workspaceId ||
      workspaceId !== browserWorkspaceId ||
      !browserActorId ||
      !shellActorId ||
      shellActorId === browserActorId
    )
      return;
    // The persisted shell can belong to the previous account after a tab changes sign-in.
    void withFreshApiReads(() => refetch({ cancelRefetch: false }));
  }, [browserActorId, browserWorkspaceId, refetch, shellActorId, workspaceId]);
  return workspaceId &&
    workspaceId === browserWorkspaceId &&
    shellActorId &&
    shellActorId === browserActorId
    ? { workspaceId, actorId: shellActorId }
    : null;
}

export function samePromotionScope(
  first: ApiRequestScope | null,
  second: ApiRequestScope | null,
) {
  return Boolean(
    first &&
    second &&
    first.workspaceId === second.workspaceId &&
    first.actorId === second.actorId,
  );
}

export function isCurrentPromotionScope(scope: ApiRequestScope) {
  return scopeKey(scope.workspaceId, scope.actorId) === browserScope();
}
