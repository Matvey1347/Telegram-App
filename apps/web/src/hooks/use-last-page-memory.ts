"use client";

import { useLayoutEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useAppPathname } from "@/hooks/use-app-pathname";
import {
  LAST_PAGE_SCOPE,
  LAUNCH_PENDING_ATTRIBUTE,
  resolveLaunchRedirect,
  toRestorablePath,
} from "@/lib/last-page";
import { readRememberedTab, writeRememberedTab } from "@/lib/remembered-tab-cookie";

/** One decision per page load: a cold start / reload decides once, in-app visits to "/" never redirect. */
let launchDecided = false;

function revealPage() {
  document.documentElement.removeAttribute(LAUNCH_PENDING_ATTRIBUTE);
}

/**
 * Saves the current page per workspace and, on a fresh launch of "/", replaces
 * the URL with the saved one. `workspaceId` must be the verified selected
 * workspace (null while the workspace list is still loading); `canOpen` checks
 * route access for that workspace. Nothing is saved before the launch decision.
 */
export function useLastPageMemory(
  workspaceId: string | null | undefined,
  canOpen?: (path: string) => boolean,
) {
  const pathname = useAppPathname();
  const router = useRouter();
  const lastSeen = useRef<{ workspaceId: string; pathname: string } | null>(null);
  const canOpenRef = useRef(canOpen);
  useLayoutEffect(() => {
    canOpenRef.current = canOpen;
  });

  useLayoutEffect(() => {
    if (!workspaceId || !pathname) return;
    if (!launchDecided) {
      launchDecided = true;
      const target = resolveLaunchRedirect({
        pathname,
        search: window.location.search,
        hash: window.location.hash,
        saved: readRememberedTab(LAST_PAGE_SCOPE, workspaceId),
        canOpen: canOpenRef.current,
      });
      if (target && target !== pathname) {
        router.replace(target);
        // The page stays hidden until the target route has rendered (pathname effect below).
        return;
      }
    }
    revealPage();
    // A workspace switch keeps the old URL for a moment: do not stamp it onto the new workspace.
    const switchedWorkspaceOnly =
      lastSeen.current && lastSeen.current.workspaceId !== workspaceId && lastSeen.current.pathname === pathname;
    lastSeen.current = { workspaceId, pathname };
    if (switchedWorkspaceOnly) return;
    // Detail pages store their static parent; service pages (login, errors) store nothing.
    const restorable = toRestorablePath(pathname);
    if (restorable) writeRememberedTab(LAST_PAGE_SCOPE, workspaceId, restorable);
  }, [pathname, workspaceId, router]);
}
