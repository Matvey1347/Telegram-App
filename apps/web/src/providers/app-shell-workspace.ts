"use client";

import type { WorkspaceInfo } from "@/lib/api";
import { createContext, useContext } from "react";

export const AppShellWorkspaceContext = createContext<{
  workspaceId: string;
  availableWorkspaces: readonly WorkspaceInfo[];
  onSwitchWorkspace: (id: string) => Promise<void>;
} | null>(null);

export function useAppShellWorkspace() {
  return useContext(AppShellWorkspaceContext);
}
