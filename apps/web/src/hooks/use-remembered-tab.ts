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
  const stored = useSyncExternalStore(
    subscribe,
    () => (workspaceId ? pick(readRememberedTab(scope, workspaceId), allowedValues) : null),
    () => null,
  );
  const [pickedState, setPicked] = useState<{ workspaceId: string | null | undefined; tab: T } | null>(null);
  const picked = pickedState && pickedState.workspaceId === workspaceId ? pickedState.tab : null;
  const explicit = pick(explicitValue, allowedValues);
  const tab = explicit ?? picked ?? stored ?? defaultValue;

  useEffect(() => {
    if (workspaceId && explicit) writeRememberedTab(scope, workspaceId, explicit);
  }, [explicit, scope, workspaceId]);

  const setTab = useCallback(
    (next: T) => {
      setPicked({ workspaceId, tab: next });
      if (workspaceId) writeRememberedTab(scope, workspaceId, next);
    },
    [scope, workspaceId],
  );
  return [tab, setTab] as const;
}
