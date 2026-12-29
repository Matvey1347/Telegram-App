"use client";

import { useState } from "react";
import { useAppPathname } from "@/hooks/use-app-pathname";
import { useQueryClient } from "@tanstack/react-query";
import { withFreshApiReads } from "@/lib/api";
import { runProgressSequence } from "@/lib/progress";
import { clearRefreshableCache, reloadWorkspaceData } from "@/lib/refresh-app-data";
import { useAppToast } from "@/providers/toast-provider";
import { useI18n } from "@/providers/i18n-provider";
import { useAppearance } from "@/providers/appearance-provider";

export function useGlobalRefresh() {
  const pathname = useAppPathname();
  const qc = useQueryClient();
  const { t } = useI18n();
  const { appearance } = useAppearance();
  const { pushToast, setProgress, clearProgress } = useAppToast();
  const [refreshing, setRefreshing] = useState(false);

  const handleGlobalRefresh = async () => {
    setRefreshing(true);
    try {
      // The dashboard shows block skeletons while it reloads; no progress alert.
      if (pathname === "/" || appearance.design === "v2") {
        await withFreshApiReads(async () => {
          await clearRefreshableCache(qc);
          await reloadWorkspaceData(qc);
        });
        return;
      }
      await withFreshApiReads(async () =>
        runProgressSequence({
          api: { pushToast, setProgress, clearProgress },
          id: `global-refresh:${Date.now()}`,
          title: t("navigation.refreshingWorkspace"),
          steps: [
            {
              message: t("navigation.clearCache"),
              run: async () => clearRefreshableCache(qc),
            },
            {
              message: t("navigation.refetch"),
              run: () => reloadWorkspaceData(qc),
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

  return { refreshing, handleGlobalRefresh };
}
