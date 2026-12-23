import type { AgentsOverview } from "@telegram-system/shared";
import { api } from "@/lib/api";

const url = "/operations/agents";
const post = async (path: string, body: object) =>
  (await api.post<AgentsOverview>(`${url}${path}`, body)).data;

export const agentKeys = {
  overview: (workspaceId: string) =>
    ["operations", "agents", workspaceId, "overview"] as const,
};

/** Every action answers with the whole overview, so no second read is needed. */
export const agentsApi = {
  overview: async () => (await api.get<AgentsOverview>(url)).data,
  setStopped: (stopped: boolean) => post("/stop", { stopped }),
  setEnabled: (key: string, enabled: boolean) =>
    post(`/${encodeURIComponent(key)}/enabled`, { enabled }),
  run: (key: string, body: { subjectKey?: string; dryRun: boolean }) =>
    post(`/${encodeURIComponent(key)}/run`, body),
  revert: (changeId: string) =>
    post(`/changes/${encodeURIComponent(changeId)}/revert`, {}),
};
