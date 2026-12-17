"use client";

import { useLayoutEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { isRememberablePath, LAST_PAGE_SCOPE, resolveLaunchRedirect } from "@/lib/last-page";
import { readRememberedTab, writeRememberedTab } from "@/lib/remembered-tab-cookie";

const LAUNCH_HANDLED_KEY = "nexeloq-last-page-launch-handled";

function launchAlreadyHandled() {
  try {
    return window.sessionStorage.getItem(LAUNCH_HANDLED_KEY) === "1";
  } catch {
    return false;
  }
}

function markLaunchHandled() {
  try {
    window.sessionStorage.setItem(LAUNCH_HANDLED_KEY, "1");
  } catch {
    // Without sessionStorage the in-memory guard below still prevents loops in this page load.
  }
}

let handledInThisPageLoad = false;

/**
 * Saves the current internal page per workspace and, on the first mount of a
 * fresh app launch ("/" without deep link), replaces the URL with the saved one.
 * The redirect runs once per launch (session + page-load guards), so it cannot loop.
 */
export function useLastPageMemory(workspaceId: string | null | undefined) {
  const pathname = usePathname();
  const router = useRouter();
  const lastSeen = useRef<{ workspaceId: string; pathname: string } | null>(null);

  useLayoutEffect(() => {
    if (!workspaceId || !pathname) return;
    if (!handledInThisPageLoad) {
      handledInThisPageLoad = true;
      if (!launchAlreadyHandled()) {
        markLaunchHandled();
        const target = resolveLaunchRedirect({
          pathname,
          search: window.location.search,
          hash: window.location.hash,
          saved: readRememberedTab(LAST_PAGE_SCOPE, workspaceId),
        });
        if (target && target !== pathname) {
          router.replace(target);
          return;
        }
      }
    }
    // A workspace switch keeps the old URL for a moment: do not stamp it onto the new workspace.
    const switchedWorkspaceOnly =
      lastSeen.current && lastSeen.current.workspaceId !== workspaceId && lastSeen.current.pathname === pathname;
    lastSeen.current = { workspaceId, pathname };
    if (switchedWorkspaceOnly) return;
    // The dashboard "/" is a valid last page too (it overrides an older remembered page).
    if (pathname === "/" || isRememberablePath(pathname)) writeRememberedTab(LAST_PAGE_SCOPE, workspaceId, pathname);
  }, [pathname, workspaceId, router]);
}
