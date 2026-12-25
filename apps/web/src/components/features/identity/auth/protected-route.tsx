"use client";

import { PropsWithChildren, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAppPathname } from "@/hooks/use-app-pathname";
import { useAuth } from "@/hooks/use-auth";
import { isApiNetworkError } from "@/lib/api";
import {
  consumeAuthReturnTo,
  getAuthRedirectParam,
  getAuthRedirectPath,
  isAuthPath,
  giveUpLoginLoad,
  isLeavingForLogin,
  LOGIN_LOAD_TIMEOUT_MS,
  rememberAuthReturnTo,
} from "@/lib/features/identity/auth";
import { useAppToast } from "@/providers/toast-provider";
import { Skeleton } from "@/components/ui/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import {
  resolveWorkspacePath,
  workspacePathIsAllowed,
  notificationWorkspaceDestination,
} from "@/lib/features/workspace/workspace-route-access";
import { NotificationNavigationCoordinator } from "@/providers/notification-navigation-coordinator";

export function ProtectedRoute({ children }: PropsWithChildren) {
  const pathname = useAppPathname();
  const router = useRouter();
  const {
    isTokenReady,
    isAuthResolved,
    isLoading,
    isAuthenticated,
    error,
    workspace,
  } = useAuth();
  const { pushToast } = useAppToast();
  const i18n = useOptionalI18n();
  const networkError =
    i18n?.t("common.error.network") ??
    "Unable to connect to the server. Please try again later.";
  const loadingLabel = i18n?.t("common.loading") ?? "Loading…";
  const isAuthPage = isAuthPath(pathname);
  const isEntryAuthPage = pathname === "/login" || pathname === "/register";
  const [mounted, setMounted] = useState(false);
  const hasShownConnectionAlertRef = useRef(false);
  const hasConnectionIssue = Boolean(isApiNetworkError(error));
  const destinationWorkspace = typeof window === "undefined" ? null : notificationWorkspaceDestination(`${pathname}${window.location.search}`);
  const pendingWorkspaceDestination = Boolean(destinationWorkspace && destinationWorkspace !== workspace?.id);
  const hasWorkspaceRouteAccess = pendingWorkspaceDestination || workspacePathIsAllowed(
    pathname,
    workspace?.access,
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted || !isTokenReady) return;

    if (hasConnectionIssue) {
      if (!hasShownConnectionAlertRef.current) {
        hasShownConnectionAlertRef.current = true;
        pushToast(networkError, "error");
      }
      return;
    }

    hasShownConnectionAlertRef.current = false;
  }, [mounted, isTokenReady, hasConnectionIssue, networkError, pushToast]);

  useEffect(() => {
    if (!mounted) return;

    if (isAuthPage) {
      if (isEntryAuthPage && !isLoading && isAuthenticated) {
        router.replace(resolveWorkspacePath(consumeAuthReturnTo(getAuthRedirectParam()), workspace?.access, workspace?.id));
      }
      return;
    }

    if (!isAuthResolved) return;

    if (hasConnectionIssue) {
      return;
    }

    if (!isLoading && !isAuthenticated) {
      const openLogin = () => {
        rememberAuthReturnTo();
        router.replace(getAuthRedirectPath());
      };
      if (!isLeavingForLogin()) {
        openLogin();
        return;
      }
      const timer = window.setTimeout(() => {
        giveUpLoginLoad();
        openLogin();
      }, LOGIN_LOAD_TIMEOUT_MS);
      return () => window.clearTimeout(timer);
    }

    if (!isLoading && isAuthenticated && !hasWorkspaceRouteAccess) {
      router.replace(resolveWorkspacePath(pathname, workspace?.access));
    }
  }, [
    mounted,
    isTokenReady,
    isAuthResolved,
    isLoading,
    isAuthenticated,
    isAuthPage,
    isEntryAuthPage,
    router,
    pathname,
    hasConnectionIssue,
    hasWorkspaceRouteAccess,
    workspace?.access,
    workspace?.id,
  ]);

  if (isAuthPage) {
    return <>{children}</>;
  }

  if (!mounted || !isTokenReady) {
    return <FullScreenLoader label={loadingLabel} />;
  }

  if (hasConnectionIssue && isAuthenticated) {
    return pendingWorkspaceDestination ? <NotificationNavigationCoordinator>{children}</NotificationNavigationCoordinator> : <>{children}</>;
  }

  if (isLoading || !isAuthenticated || !hasWorkspaceRouteAccess) {
    return <FullScreenLoader label={loadingLabel} />;
  }

  return pendingWorkspaceDestination ? <NotificationNavigationCoordinator>{children}</NotificationNavigationCoordinator> : <>{children}</>;
}

function FullScreenLoader({ label }: { label: string }) {
  return (
    <div
      className="min-h-dvh bg-neutral-950 text-neutral-100"
      role="status"
      aria-label={label}
    >
      <span className="sr-only">{label}</span>
      <aside className="fixed inset-y-0 left-0 hidden w-64 border-r border-neutral-800 bg-neutral-950 p-5 lg:block">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="mt-2 h-4 w-32" />
        <Skeleton className="mt-8 h-10 w-full" />
        <Skeleton className="mt-5 h-24 w-full" />
        <div className="mt-6 space-y-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-10 w-full" />
        </div>
      </aside>
      <header className="fixed inset-x-0 top-0 z-20 flex h-[calc(3.5rem+env(safe-area-inset-top))] items-center gap-3 border-b border-neutral-800 bg-neutral-950 px-[max(.75rem,env(safe-area-inset-left))] pt-[env(safe-area-inset-top)] pr-[max(.75rem,env(safe-area-inset-right))] lg:hidden">
        <Skeleton className="h-10 w-10" />
        <Skeleton className="h-4 w-32" />
      </header>
      <main className="px-4 pb-4 pt-[calc(4.5rem+env(safe-area-inset-top))] sm:px-5 sm:pb-5 lg:ml-64 lg:p-5">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="mt-3 h-4 w-72 max-w-full" />
        <div className="mt-6 rounded-lg border border-neutral-800 bg-neutral-900 p-4 sm:p-5">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="mt-3 h-10 w-56 max-w-full" />
        </div>
        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 8 }, (_, index) => (
            <div
              key={index}
              className="rounded-lg border border-neutral-800 bg-neutral-900 p-4 sm:p-5"
            >
              <Skeleton className="h-4 w-24" />
              <Skeleton className="mt-4 h-8 w-32" />
              <Skeleton className="mt-3 h-3 w-4/5" />
            </div>
          ))}
        </div>
        <div className="mt-6 grid gap-6 xl:grid-cols-2">
          <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-4 sm:p-5">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="mt-5 h-64 w-full" />
          </div>
          <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-4 sm:p-5">
            <Skeleton className="h-5 w-28" />
            <Skeleton className="mt-5 h-64 w-full" />
          </div>
        </div>
      </main>
    </div>
  );
}
