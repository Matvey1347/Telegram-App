"use client";

import { useEffect } from "react";
import { publicWebEnvironment } from "@/config/public-env";
import { telegramSystemBotApi } from "@/lib/api";

let lastSyncedWorkspaceId = "";
let requestedWorkspaceId = "";
let workspaceSyncPromise: Promise<void> | null = null;

function syncWorkspaceSelection(workspaceId: string) {
  requestedWorkspaceId = workspaceId;
  if (lastSyncedWorkspaceId === workspaceId)
    return workspaceSyncPromise ?? Promise.resolve();
  if (workspaceSyncPromise) return workspaceSyncPromise;

  let shouldProcessLatestRequest = true;
  workspaceSyncPromise = (async () => {
    while (requestedWorkspaceId !== lastSyncedWorkspaceId) {
      const targetWorkspaceId = requestedWorkspaceId;
      try {
        await telegramSystemBotApi.selectCurrentWorkspace();
        lastSyncedWorkspaceId = targetWorkspaceId;
      } catch {
        // An unconnected bot is expected; retry on a later mount or workspace change.
        shouldProcessLatestRequest = requestedWorkspaceId !== targetWorkspaceId;
        break;
      }
    }
  })().finally(() => {
    workspaceSyncPromise = null;
    if (
      shouldProcessLatestRequest &&
      requestedWorkspaceId !== lastSyncedWorkspaceId
    )
      void syncWorkspaceSelection(requestedWorkspaceId);
  });
  return workspaceSyncPromise;
}

/**
 * Keeps the connected System Bot aligned with the website-owned selection.
 * One-way only (R285): the bot never switches the website workspace.
 */
export function useSystemBotWorkspaceSync(workspaceId: string) {
  useEffect(() => {
    if (!workspaceId || publicWebEnvironment.liveMode) return;
    void syncWorkspaceSelection(workspaceId);
  }, [workspaceId]);
}
