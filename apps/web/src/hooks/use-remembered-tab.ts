"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  readRememberedTab,
  REMEMBERED_TAB_EVENT,
  writeRememberedTab,
} from "@/lib/remembered-tab-cookie";

function subscribe(onChange: () => void) {
  window.addEventListener(REMEMBERED_TAB_EVENT, onChange);
  return () => window.removeEventListener(REMEMBERED_TAB_EVENT, onChange);
}

/** Workspace id known synchronously on the client, before the auth query resolves (no default-tab frame). */
function syncWorkspaceId(workspaceId: string | null | undefined) {
  if (workspaceId) return workspaceId;
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem("selected-workspace-id") || null;
  } catch {
    return null;
  }
}

function pick<T extends string>(value: string | null | undefined, allowed: readonly T[]): T | null {
  return allowed.includes(value as T) ? (value as T) : null;
}

/**
 * Remembers the last selected tab per section + workspace in a device-local
 * cookie. Priority: explicitValue (URL/deep link) > cookie > defaultValue.
 * The server/hydration snapshot is the default, so SSR markup never mismatches;
 * the cookie is applied on the client once the workspace id is known.
 */
export function useRememberedTab<T extends string>({
  scope,
  workspaceId,
  allowedValues,
  defaultValue,
  explicitValue,
}: {
  scope: string;
  workspaceId: string | null | undefined;
  allowedValues: readonly T[];
  defaultValue: T;
  explicitValue?: string | null;
}) {
  const resolvedWorkspaceId = syncWorkspaceId(workspaceId);
  const stored = useSyncExternalStore(
    subscribe,
    () => (resolvedWorkspaceId ? pick(readRememberedTab(scope, resolvedWorkspaceId), allowedValues) : null),
    () => null,
  );
  const [pickedState, setPicked] = useState<{ workspaceId: string | null | undefined; tab: T } | null>(null);
  const picked = pickedState && pickedState.workspaceId === resolvedWorkspaceId ? pickedState.tab : null;
  const explicit = pick(explicitValue, allowedValues);
  const tab = explicit ?? picked ?? stored ?? defaultValue;

  useEffect(() => {
    if (resolvedWorkspaceId && explicit) writeRememberedTab(scope, resolvedWorkspaceId, explicit);
  }, [explicit, scope, resolvedWorkspaceId]);

  const setTab = useCallback(
    (next: T) => {
      setPicked({ workspaceId: resolvedWorkspaceId, tab: next });
      if (resolvedWorkspaceId) writeRememberedTab(scope, resolvedWorkspaceId, next);
    },
    [scope, resolvedWorkspaceId],
  );
  return [tab, setTab] as const;
}
