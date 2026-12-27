"use client";

import Link from "@/components/navigation/link";
import { useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { CalendarDays, History, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Plus, RefreshCw, X } from "lucide-react";
import { NotificationCenter } from "@/components/features/operations/notifications/notification-center";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { GlobalSearchButton } from "@/components/layout/global-search-box";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { PullToRefresh } from "@/components/layout/pull-to-refresh";
import { SystemBrandLogo } from "@/components/layout/system-brand-logo";
import { publicWebEnvironment } from "@/config/public-env";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import { FinanceDisplayProvider } from "@/providers/finance-display-provider";
import { useI18n } from "@/providers/i18n-provider";
import { canOpenNavigationPath } from "../navigation-model";
import { useAppShellState } from "../use-app-shell-state";
import { BottomBar } from "./bottom-bar";
import { createMenuFor } from "./create-actions";
import { CreateSheet } from "./create-sheet";
import { CreateWindowHost } from "./create-window-host";
import { NavigationV2 } from "./navigation-v2";
import { ThemeChoice } from "./theme-choice";
import { useSlidePanel } from "./use-slide-panel";
import styles from "./app-shell-v2.module.css";

/**
 * Shell of the green redesign. It shares state, routes and access rules with the classic
 * shell (`useAppShellState`, `navigation-model`) and none of its markup or styles.
 */
export function AppShellV2({ children }: { children?: ReactNode | ((regionalControls: ReactNode) => ReactNode) }) {
  const { t } = useI18n();
  const shell = useAppShellState();
  const { pathname, currentAccount, activeWorkspace, activeWorkspaceId, refreshing, sidebarCollapsed } = shell;
  // The first resolved workspace belongs to the already mounted page; later switches reset it.
  const [pageWorkspace, setPageWorkspace] = useState({ id: activeWorkspaceId, generation: 0 });
  if (activeWorkspaceId && activeWorkspaceId !== pageWorkspace.id) {
    setPageWorkspace({ id: activeWorkspaceId, generation: pageWorkspace.generation + (pageWorkspace.id ? 1 : 0) });
  }
  const [menuOpen, setMenuOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const closeMenu = () => setMenuOpen(false);
  const menuRef = useSlidePanel<HTMLElement>(menuOpen, closeMenu);
  const access = {
    canViewAdmin: shell.canViewSystemLogs,
    effectiveFeatureIds: activeWorkspace?.access?.featureIds,
    effectivePermissionKeys: activeWorkspace?.access?.permissionKeys,
  };
  const createActions = createMenuFor(activeWorkspace?.access);
  const openCreate = createActions.length ? () => setCreateOpen(true) : undefined;
  const refresh = () => void shell.handleGlobalRefresh();
  const accountName = currentAccount?.name || currentAccount?.email || t("navigation.user");
  const collapseLabel = t(sidebarCollapsed ? "navigation.expandMenu" : "navigation.collapseMenu");

  const avatar = (
    <IconAvatar icon={currentAccount?.avatarPresentation} label={accountName} bordered={false} size="md" className="!rounded-full shrink-0" />
  );
  const accountPage = pathname === "/account" ? "page" as const : undefined;
  const preferences = <LanguageSwitcher label={t("navigation.preferences")}><ThemeChoice /></LanguageSwitcher>;

  return (
    <FinanceDisplayProvider
      userId={currentAccount?.id}
      workspaceId={activeWorkspaceId}
      primaryCurrency={activeWorkspace?.primaryCurrency}
      canChoose={shell.canViewFinance}
      loadRates={pathname === "/finance" || pathname === "/workspace-members" || pathname === "/settings"}
    >
      <CreateWindowHost pathname={pathname}>
      <div className={styles.shell}>
        <PullToRefresh refreshing={refreshing} onRefresh={refresh} />
        <div className={styles.backdrop} data-open={menuOpen} aria-hidden="true" onClick={closeMenu} />
        <aside
          ref={menuRef}
          id="v2-menu"
          tabIndex={-1}
          role={menuOpen ? "dialog" : undefined}
          aria-modal={menuOpen || undefined}
          aria-label={t("navigation.sidebar")}
          data-v2-sidebar
          data-open={menuOpen}
          data-peek-blocked={shell.sidebarPeekBlocked}
          className={styles.sidebar}
          onPointerLeave={() => shell.setSidebarPeekBlocked(false)}
          onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) shell.setSidebarPeekBlocked(false); }}
          onClickCapture={(event) => { if ((event.target as HTMLElement).closest("a")) closeMenu(); }}
        >
          <div className={styles.sidebarHead}>
            <Link href="/" className={styles.brand}><SystemBrandLogo compact /></Link>
            <button type="button" className={`${styles.iconButton} ${styles.phoneOnly}`} aria-label={t("navigation.close")} onClick={closeMenu}>
              <X size={20} aria-hidden="true" />
            </button>
            <button type="button" className={`${styles.iconButton} ${styles.collapseButton}`} aria-label={collapseLabel} title={collapseLabel}
              aria-expanded={!sidebarCollapsed} onClick={shell.toggleSidebar}>
              {sidebarCollapsed ? <PanelLeftOpen size={18} aria-hidden="true" /> : <PanelLeftClose size={18} aria-hidden="true" />}
            </button>
          </div>
          {openCreate && (
            <button type="button" className={styles.createButton} aria-haspopup="dialog" aria-expanded={createOpen}
              aria-controls="v2-create" title={t("navigation.create")} onClick={openCreate}>
              <Plus size={20} aria-hidden="true" /><span>{t("navigation.create")}</span>
            </button>
          )}
          <NavigationV2 pathname={pathname} workspaceId={activeWorkspace?.id} access={access} />
          <div className={styles.sidebarFoot}>
            <div className={styles.phoneOnly}>
              <div className={styles.regional}>{preferences}</div>
              <button type="button" className={styles.footRow} disabled={refreshing} aria-busy={refreshing} onClick={refresh}>
                <RefreshCw size={20} strokeWidth={1.8} aria-hidden="true" className={refreshing ? "animate-spin" : undefined} />
                {t("navigation.refreshData")}
              </button>
              <OldDesignLink pathname={pathname} />
            </div>
            <div className={styles.profile}>
              <Link href="/account" aria-label={t("navigation.myProfile")} aria-current={accountPage}>
                {avatar}
                <span className={styles.profileText}>
                  <b>{currentAccount?.name || t("navigation.myProfile")}</b>
                  <small>{currentAccount?.email || t("navigation.accountSettings")}</small>
                </span>
              </Link>
              <button type="button" className={styles.iconButton} aria-label={t("navigation.logout")} title={t("navigation.logout")} onClick={shell.handleLogout}>
                <LogOut size={18} aria-hidden="true" />
              </button>
            </div>
          </div>
        </aside>
        <div className={styles.column}>
          <header className={styles.header}>
            <button type="button" className={`${styles.iconButton} ${styles.phoneOnly}`} aria-label={t("navigation.open")}
              aria-expanded={menuOpen} aria-controls="v2-menu" onClick={() => setMenuOpen(true)}>
              <Menu size={22} aria-hidden="true" />
            </button>
            <Link href="/" className={`${styles.brand} ${styles.phoneOnly}`}><SystemBrandLogo compact /></Link>
            <div className={styles.tools}>
              <div className={styles.desktopOnly}>
                {preferences}
                <button type="button" className={styles.iconButton} disabled={refreshing} aria-busy={refreshing}
                  aria-label={t("navigation.refreshData")} title={t("navigation.refreshData")} onClick={refresh}>
                  <RefreshCw size={20} aria-hidden="true" className={refreshing ? "animate-spin" : undefined} />
                </button>
              </div>
              {canOpenNavigationPath("/publication-calendar", access) && (
                <Link href="/publication-calendar" className={styles.iconButton} aria-label={t("navigation.publicationCalendar")}
                  title={t("navigation.publicationCalendar")} aria-current={pathname === "/publication-calendar" ? "page" : undefined}>
                  <CalendarDays size={21} aria-hidden="true" />
                </Link>
              )}
              <GlobalSearchButton />
              <NotificationCenter workspaceId={activeWorkspaceId} compact
                enabled={shell.canViewNotifications && publicWebEnvironment.liveMode !== "operator"} />
              <Link href="/account" className={`${styles.iconButton} ${styles.account}`} aria-label={`${t("navigation.myProfile")}: ${accountName}`}
                title={accountName} aria-current={accountPage}>{avatar}</Link>
            </div>
          </header>
          <main className={styles.main} data-crm-inbox={pathname === "/ad-sales/inbox" || undefined}>
            <div key={pageWorkspace.generation} className={styles.page}>
              <AppShellWorkspaceContext.Provider
                value={activeWorkspace || pathname === "/settings" ? {
                  workspaceId: activeWorkspaceId,
                  availableWorkspaces: shell.workspaces ?? [],
                  onSwitchWorkspace: shell.switchWorkspace,
                } : null}
              >
                {/* Language, currency and refresh live in the bar and the menu, so pages get no inline copy. */}
                {typeof children === "function" ? children(null) : children}
              </AppShellWorkspaceContext.Provider>
            </div>
          </main>
        </div>
        <BottomBar pathname={pathname} access={access} createOpen={createOpen} onCreate={openCreate} />
        <CreateSheet open={createOpen} actions={createActions} onClose={() => setCreateOpen(false)} />
      </div>
      </CreateWindowHost>
    </FinanceDisplayProvider>
  );
}

/** The same page in the old design. `/old` is a route handler, so it needs a real navigation, not `Link`. */
function OldDesignLink({ pathname }: { pathname: string }) {
  const { t } = useI18n();
  const search = useSearchParams().toString();
  return (
    <a href={`/old${pathname === "/" ? "" : pathname}${search && `?${search}`}`} className={styles.footRow}>
      <History size={20} strokeWidth={1.8} aria-hidden="true" />
      {t("navigation.oldDesign")}
    </a>
  );
}
