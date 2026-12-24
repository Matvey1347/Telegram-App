"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useAppPathname } from "@/hooks/use-app-pathname";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { logout } from "@/lib/features/identity/auth";
import { accountApi } from "@/lib/api";
import { clearPersistedQueryCache } from "@/providers/query-provider";
import { canOpenNavigationPath } from "./navigation-model";
import { useLastPageMemory } from "@/hooks/use-last-page-memory";
import { useAccountAppearanceSync } from "./use-appearance-preference";
import { useDesignIcons } from "./use-design-icons";
import { useAppearance } from "@/providers/appearance-provider";
import { useI18n } from "@/providers/i18n-provider";
import { accountKeys } from "@/lib/query-keys";
import { useGlobalRefresh } from "./use-global-refresh";
import { useSystemBotWorkspaceSync } from "@/components/layout/use-system-bot-workspace-sync";
import { useWorkspaceSwitch } from "./use-workspace-switch";

const sidebarPreferenceEvent = "nexeloq-sidebar-preference";

function subscribeToSidebarPreference(callback: () => void) {
  window.addEventListener(sidebarPreferenceEvent, callback);
  const syncStorage = (event: StorageEvent) => {
    if (event.key !== "nexeloq-sidebar-collapsed" && event.key !== null) return;
    document.documentElement.dataset.nexeloqSidebarCollapsed = String(event.newValue === "true");
    callback();
  };
  window.addEventListener("storage", syncStorage);
  return () => {
    window.removeEventListener(sidebarPreferenceEvent, callback);
    window.removeEventListener("storage", syncStorage);
  };
}

function readSidebarPreference() {
  return document.documentElement.dataset.nexeloqSidebarCollapsed === "true";
}

/** Account, workspace, access and sidebar state of the app shell, shared by both designs. */
export function useAppShellState() {
  const { locale, setLocale } = useI18n();
  const pathname = useAppPathname();
  const qc = useQueryClient();
  const sidebarCollapsed = useSyncExternalStore(subscribeToSidebarPreference, readSidebarPreference, () => false);
  const [sidebarPeekBlocked, setSidebarPeekBlocked] = useState(true);
  const toggleSidebar = () => {
    const next = !sidebarCollapsed;
    document.documentElement.dataset.nexeloqSidebarCollapsed = String(next);
    try {
      localStorage.setItem("nexeloq-sidebar-collapsed", String(next));
    } catch {
      // The sidebar remains usable when storage is blocked.
    }
    setSidebarPeekBlocked(next);
    window.dispatchEvent(new Event(sidebarPreferenceEvent));
  };
  const { refreshing, handleGlobalRefresh } = useGlobalRefresh();
  const { workspaces, selectedWorkspaceId, activeWorkspaceId, switchWorkspace } = useWorkspaceSwitch();
  const { data: currentAccount } = useQuery({
    queryKey: accountKeys.shell(),
    queryFn: accountApi.shell,
  });
  useEffect(() => {
    if (currentAccount?.locale && currentAccount.locale !== locale) {
      void setLocale(currentAccount.locale);
    }
  }, [currentAccount?.locale, locale, setLocale]);
  useAccountAppearanceSync(currentAccount);
  useDesignIcons(useAppearance().appearance.design);
  const handleLogout = () => {
    qc.clear();
    clearPersistedQueryCache();
    void logout();
  };

  useSystemBotWorkspaceSync(activeWorkspaceId);
  const activeWorkspace = (workspaces ?? []).find(
    (workspace) => workspace.id === activeWorkspaceId,
  );
  const canViewFinance = activeWorkspace?.access?.permissionKeys.includes("finance.view") ??
    ["owner", "admin"].includes(activeWorkspace?.role ?? "");
  const canViewSystemLogs =
    activeWorkspace?.access?.permissionKeys.includes(
      "operations.viewSystemLogs",
    ) ??
    (activeWorkspace?.role === "owner" || activeWorkspace?.role === "admin");
  // Only a workspace confirmed by the loaded list may drive the last-page memory (no stale localStorage id).
  useLastPageMemory(
    activeWorkspace && selectedWorkspaceId === activeWorkspace.id ? activeWorkspace.id : null,
    (path) =>
      canOpenNavigationPath(path, {
        canViewAdmin: canViewSystemLogs,
        effectiveFeatureIds: activeWorkspace?.access?.featureIds,
        effectivePermissionKeys: activeWorkspace?.access?.permissionKeys,
      }),
  );
  const canViewNotifications =
    activeWorkspace?.role === "owner" ||
    Boolean(
      activeWorkspace?.access?.permissionKeys.includes(
        "operations.notifications",
      ),
    );
  return {
    pathname, currentAccount, handleLogout, refreshing, handleGlobalRefresh,
    workspaces, activeWorkspace, activeWorkspaceId, switchWorkspace,
    canViewFinance, canViewSystemLogs, canViewNotifications,
    sidebarCollapsed, sidebarPeekBlocked, setSidebarPeekBlocked, toggleSidebar,
  };
}
