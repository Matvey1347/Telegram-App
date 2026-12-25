"use client";

import { PropsWithChildren, Suspense } from "react";
import { ProtectedRoute } from "@/components/features/identity/auth/protected-route";
import type { AppLocale } from "@/i18n/types";
import type { Appearance } from "@/lib/appearance";
import { AppearanceProvider } from "./appearance-provider";
import { ClientErrorReporter } from "./client-error-reporter";
import { I18nProvider } from "./i18n-provider";
import { NotificationNavigationCoordinator } from "./notification-navigation-coordinator";
import { NotificationServiceWorkerProvider } from "./notification-service-worker-provider";
import { QueryProvider } from "./query-provider";
import { TabIdentityProvider } from "./tab-identity-provider";
import { TelegramSystemBotImportConflictProvider } from "./telegram-system-bot-import-conflict-provider";
import { ToastProvider, useAppToast } from "./toast-provider";
import { BackgroundModalProvider } from "./background-modal-provider";
import { WorkspaceJobsProvider } from "./workspace-jobs-provider";
import { isAuthPath } from "@/lib/features/identity/auth";
import { useAppPathname } from "@/hooks/use-app-pathname";

function BackgroundModalNotifications({ children }: PropsWithChildren) {
  const { pushToast } = useAppToast();
  return <BackgroundModalProvider onSuccess={(snapshot) => {
    const submission = snapshot as { title?: string; type?: string } | undefined;
    if (submission?.type === "vp") pushToast(`${submission.title || "Promotion"}: scheduling started.`, "success");
  }}>{children}</BackgroundModalProvider>;
}

export function AppProvider({
  children,
  initialLocale = "en",
  initialAppearance,
  initialNewDesign,
}: PropsWithChildren<{ initialLocale?: AppLocale; initialAppearance?: Appearance; initialNewDesign?: boolean }>) {
  const isAuthRoute = isAuthPath(useAppPathname() || "/");
  const routeContent = (
    <ClientErrorReporter>
      <ProtectedRoute>
        {isAuthRoute ? children : (
          <NotificationNavigationCoordinator>{children}</NotificationNavigationCoordinator>
        )}
      </ProtectedRoute>
    </ClientErrorReporter>
  );
  return (
    <AppearanceProvider initialAppearance={initialAppearance} initialNewDesign={initialNewDesign}>
    <I18nProvider initialLocale={initialLocale}>
      <QueryProvider>
        <NotificationServiceWorkerProvider>
          <ToastProvider>
            <TelegramSystemBotImportConflictProvider>
              <WorkspaceJobsProvider>
                <BackgroundModalNotifications>
                {isAuthRoute ? (
                  <>
                    <Suspense fallback={null}>
                      <TabIdentityProvider>{null}</TabIdentityProvider>
                    </Suspense>
                    {routeContent}
                  </>
                ) : (
                  <Suspense
                    fallback={
                      <ClientErrorReporter>
                        <ProtectedRoute>{children}</ProtectedRoute>
                      </ClientErrorReporter>
                    }
                  >
                    <TabIdentityProvider>{routeContent}</TabIdentityProvider>
                  </Suspense>
                )}
                </BackgroundModalNotifications>
              </WorkspaceJobsProvider>
            </TelegramSystemBotImportConflictProvider>
          </ToastProvider>
        </NotificationServiceWorkerProvider>
      </QueryProvider>
    </I18nProvider>
    </AppearanceProvider>
  );
}
