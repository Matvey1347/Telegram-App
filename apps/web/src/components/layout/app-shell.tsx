"use client";

import Link from "next/link";
import { publicWebEnvironment } from "@/config/public-env";
import { useEffect, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { logout } from "@/lib/features/identity/auth";
import {
  accountApi,
  withFreshApiReads,
  workspacesApi,
} from "@/lib/api";
import { runProgressSequence } from "@/lib/progress";
import {
  clearPersistedQueryCache,
  isWorkspaceScopedQuery,
} from "@/providers/query-provider";
import { useAppToast } from "@/providers/toast-provider";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { SystemBrandLogo } from "@/components/layout/system-brand-logo";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import { AppNavigation } from "@/components/layout/app-navigation";
import { GlobalSearchButton } from "@/components/layout/global-search-box";
import { GlobalRefreshButton } from "@/components/layout/global-refresh-button";
import { useSystemBotWorkspaceSync } from "@/components/layout/use-system-bot-workspace-sync";
import { NotificationCenter } from "@/components/features/operations/notifications/notification-center";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { MobileAccountLink } from "@/components/layout/mobile-account-link";
import { PullToRefreshIndicator } from "@/components/layout/pull-to-refresh-indicator";
import { usePullToRefresh } from "@/components/layout/use-pull-to-refresh";
import { AppPwaNavigation } from "@/components/layout/app-pwa-navigation";
import pwaStyles from "@/components/layout/app-pwa-navigation.module.css";
import { FinanceDisplayProvider } from "@/providers/finance-display-provider";
import { useI18n } from "@/providers/i18n-provider";
import { accountKeys, workspaceKeys } from "@/lib/query-keys";
import { ChevronRight, LogOut, Menu, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";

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

export function AppShell({ children }: {
  children?: React.ReactNode | ((regionalControls: React.ReactNode) => React.ReactNode);
}) {
  const { locale, setLocale, t } = useI18n();
  const pathname = usePathname();
  const qc = useQueryClient();
  const { pushToast, setProgress, clearProgress } = useAppToast();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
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
  const [refreshing, setRefreshing] = useState(false);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    return localStorage.getItem("selected-workspace-id") ?? "";
  });
  const { data: workspaces } = useQuery({
    queryKey: workspaceKeys.workspaces(),
    queryFn: workspacesApi.list,
  });
  const { data: currentAccount } = useQuery({
    queryKey: accountKeys.shell(),
    queryFn: accountApi.shell,
  });
  useEffect(() => {
    if (currentAccount?.locale && currentAccount.locale !== locale) {
      void setLocale(currentAccount.locale);
    }
  }, [currentAccount?.locale, locale, setLocale]);
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) setMobileMenuOpen(false);
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (!workspaces?.length) return;
    if (
      selectedWorkspaceId &&
      workspaces.some((workspace) => workspace.id === selectedWorkspaceId)
    )
      return;
    const nextWorkspaceId = workspaces[0].id;
    localStorage.setItem("selected-workspace-id", nextWorkspaceId);
    // Workspace list supplies the initial selected workspace fallback.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectedWorkspaceId(nextWorkspaceId);
  }, [selectedWorkspaceId, workspaces]);

  const resetWorkspaceQueries = async () => {
    await qc.cancelQueries({
      predicate: (query) => isWorkspaceScopedQuery(query.queryKey),
    });
    await qc.resetQueries({
      predicate: (query) => isWorkspaceScopedQuery(query.queryKey),
    });
    qc.removeQueries({
      predicate: (query) =>
        isWorkspaceScopedQuery(query.queryKey) &&
        query.getObserversCount() === 0,
    });
  };

  const switchWorkspace = async (workspaceId: string) => {
    if (!workspaceId || workspaceId === activeWorkspaceId) return;
    localStorage.setItem("selected-workspace-id", workspaceId);
    setSelectedWorkspaceId(workspaceId);
    clearPersistedQueryCache();
    await resetWorkspaceQueries();
    await qc.resetQueries({ queryKey: ["auth", "me"] });
    await qc.invalidateQueries({ queryKey: workspaceKeys.workspaces() });
  };

  const handleLogout = () => {
    qc.clear();
    clearPersistedQueryCache();
    logout();
  };

  const handleGlobalRefresh = async () => {
    setRefreshing(true);
    const shouldRefreshQuery = (queryKey: readonly unknown[]) => {
      const [root] = queryKey;
      return (
        root === "auth" ||
        root === "workspaces" ||
        isWorkspaceScopedQuery(queryKey)
      );
    };
    try {
      await withFreshApiReads(async () =>
        runProgressSequence({
          api: { pushToast, setProgress, clearProgress },
          id: `global-refresh:${Date.now()}`,
          title: t("navigation.refreshingWorkspace"),
          steps: [
            {
              message: t("navigation.clearCache"),
              run: async () => {
                clearPersistedQueryCache();
                qc.removeQueries({
                  predicate: (query) =>
                    shouldRefreshQuery(query.queryKey) &&
                    query.getObserversCount() === 0,
                });
              },
            },
            {
              message: t("navigation.markStale"),
              run: async () => {
                await qc.invalidateQueries({
                  predicate: (query) => shouldRefreshQuery(query.queryKey),
                  refetchType: "none",
                });
              },
            },
            {
              message: t("navigation.refetch"),
              run: async () => {
                await qc.refetchQueries(
                  {
                    predicate: (query) => shouldRefreshQuery(query.queryKey),
                    type: "active",
                  },
                  { throwOnError: true },
                );
              },
            },
            {
              message: t("navigation.finalize"),
              run: async () => {
                await Promise.resolve();
              },
            },
          ],
        }),
      );
    } catch {
      pushToast(t("navigation.refreshError"), "error");
    } finally {
      setRefreshing(false);
    }
  };

  const activeWorkspaceId = selectedWorkspaceId || workspaces?.[0]?.id || "";
  useSystemBotWorkspaceSync(activeWorkspaceId, (workspaceId) => {
    if (workspaces?.some((workspace) => workspace.id === workspaceId))
      void switchWorkspace(workspaceId);
  });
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
  const canViewNotifications =
    activeWorkspace?.role === "owner" ||
    Boolean(
      activeWorkspace?.access?.permissionKeys.includes(
        "operations.notifications",
      ),
    );
  const regionalControls = <>
    <LanguageSwitcher />
    <GlobalRefreshButton compact refreshing={refreshing} onRefresh={() => void handleGlobalRefresh()} />
    <MobileAccountLink account={currentAccount} />
  </>;
  const pull = usePullToRefresh({ refreshing, onRefresh: () => void handleGlobalRefresh() });

  return (
    <FinanceDisplayProvider
      userId={currentAccount?.id}
      workspaceId={activeWorkspaceId}
      primaryCurrency={activeWorkspace?.primaryCurrency}
      canChoose={canViewFinance}
      loadRates={pathname === "/" || pathname === "/finance" || pathname === "/workspace-members" || pathname === "/settings"}
    >
    <div className={`${pwaStyles.layout} min-h-dvh overflow-x-hidden bg-neutral-950 text-neutral-100`}>
      <PullToRefreshIndicator distance={pull.distance} ready={pull.ready} refreshing={refreshing} />
      <header className={pwaStyles.header}>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="flex h-10 w-10 items-center justify-center rounded-lg border border-neutral-800 text-neutral-200 hover:bg-neutral-900"
          aria-label={t("navigation.open")}
          aria-expanded={mobileMenuOpen}
          aria-controls="app-sidebar"
        >
          <Menu size={20} />
        </button>
        <div className={pwaStyles.headerBrand}><SystemBrandLogo compact /></div>
        {typeof children === "function" && <div className={pwaStyles.headerRegional}>{regionalControls}</div>}
      </header>
      {mobileMenuOpen ? (
        <button
          type="button"
          className="fixed inset-0 z-30 bg-black/65 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-label={t("navigation.close")}
        />
      ) : null}
      <aside
        id="app-sidebar"
        data-sidebar-peek-blocked={sidebarPeekBlocked}
        onPointerLeave={() => setSidebarPeekBlocked(false)}
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setSidebarPeekBlocked(false); }}
        aria-label={t("navigation.sidebar")}
        className={`${pwaStyles.sidebar} fixed left-0 top-0 z-40 flex h-[100dvh] w-[min(21rem,calc(100vw-0.75rem))] -translate-x-full flex-col border-r border-neutral-800 bg-neutral-950 p-4 shadow-2xl transition-transform duration-200 lg:h-screen lg:p-5 lg:z-30 lg:translate-x-0 lg:shadow-none ${mobileMenuOpen ? "!translate-x-0" : ""}`}
        onClickCapture={(event) => {
          if ((event.target as HTMLElement).closest("a"))
            setMobileMenuOpen(false);
        }}
      >
        <div className="relative mb-4 flex items-center gap-2" data-sidebar-header>
          <div data-sidebar-expanded-only className="mr-auto min-w-0 [&_img]:shrink-0 [&>span>span]:truncate">
            <SystemBrandLogo compact />
          </div>
          <div data-sidebar-utilities className="flex shrink-0 items-center gap-1">
            <GlobalSearchButton />
            <div><NotificationCenter
              workspaceId={activeWorkspaceId}
              enabled={canViewNotifications && publicWebEnvironment.liveMode !== "operator"}
              compact
            />
            </div>
            <button data-sidebar-toggle type="button" onClick={toggleSidebar}
              className="hidden size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-neutral-800 text-neutral-300 hover:bg-neutral-800 lg:flex"
              aria-label={sidebarCollapsed ? "Развернуть боковое меню" : "Скрыть боковое меню"}
              title={sidebarCollapsed ? "Развернуть боковое меню" : "Скрыть боковое меню"}
              aria-expanded={!sidebarCollapsed}>
              {sidebarCollapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-neutral-800 text-neutral-300 hover:bg-neutral-900 lg:hidden"
              aria-label={t("navigation.close")}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <AppNavigation
          pathname={pathname}
          canViewAdmin={canViewSystemLogs}
          effectiveFeatureIds={activeWorkspace?.access?.featureIds}
          effectivePermissionKeys={activeWorkspace?.access?.permissionKeys}
        />

        <div className="mt-3 space-y-2 border-t border-neutral-800 pt-3">
          <div
            data-sidebar-profile-frame
            className={`flex min-w-0 items-stretch overflow-hidden rounded-xl border transition ${
              pathname === "/account"
                ? "border-blue-700/70 bg-blue-950/30"
                : "border-neutral-800 bg-neutral-900/50 hover:border-neutral-700 hover:bg-neutral-900"
            }`}
          >
            <Link
              aria-label={t("navigation.myProfile")}
              href="/account"
              data-sidebar-profile
              className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2.5"
            >
              <IconAvatar
                icon={currentAccount?.avatarPresentation}
                label={
                  currentAccount?.name ||
                  currentAccount?.email ||
                  t("navigation.user")
                }
                bordered={false}
                size="md"
                className="!rounded-full shrink-0"
              />
              <span data-sidebar-expanded-only className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-white">
                  {currentAccount?.name || t("navigation.myProfile")}
                </span>
                <span className="block truncate text-xs text-neutral-500">
                  {currentAccount?.email || t("navigation.accountSettings")}
                </span>
              </span>
              <ChevronRight data-sidebar-expanded-only size={15} className="shrink-0 text-neutral-600" />
            </Link>
            <button
              type="button"
              data-sidebar-expanded-only
              onClick={handleLogout}
              className="flex w-11 shrink-0 items-center justify-center border-l border-neutral-800 text-neutral-500 transition hover:bg-rose-950/30 hover:text-rose-300"
              aria-label={t("navigation.logout")}
              title={t("navigation.logout")}
            >
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>
      <main className={pwaStyles.content} data-crm-inbox={pathname === "/ad-sales/inbox" || undefined}>
        {typeof children !== "function" && <div className={pwaStyles.regionalControls}>{regionalControls}</div>}
        <div
          key={activeWorkspaceId || "no-workspace"}
          className={pwaStyles.pageContent}
          data-inline-regional={typeof children === "function" || undefined}
        >
          <AppShellWorkspaceContext.Provider
            value={activeWorkspace || pathname === "/settings" ? {
              workspaceId: activeWorkspaceId,
              availableWorkspaces: workspaces ?? [],
              onSwitchWorkspace: switchWorkspace,
            } : null}
          >
            {typeof children === "function" ? children(regionalControls) : children}
          </AppShellWorkspaceContext.Provider>
        </div>
      </main>
      {pathname !== "/ad-sales/inbox" && <AppPwaNavigation
        pathname={pathname}
        effectiveFeatureIds={activeWorkspace?.access?.featureIds}
      />}
    </div>
    </FinanceDisplayProvider>
  );
}
