import type {
  AgentMessageView,
  AgentPlanDecision,
  AgentPlanItemView,
  AgentsOverview,
} from "@telegram-system/shared";
import { api } from "@/lib/api";

const url = "/operations/agents";
const post = async (path: string, body: object) =>
  (await api.post<AgentsOverview>(`${url}${path}`, body)).data;

export const agentKeys = {
  all: (workspaceId: string) => ["operations", "agents", workspaceId] as const,
  overview: (workspaceId: string) =>
    ["operations", "agents", workspaceId, "overview"] as const,
  messages: (workspaceId: string) =>
    ["operations", "agents", workspaceId, "messages"] as const,
  plan: (workspaceId: string) =>
    ["operations", "agents", workspaceId, "plan"] as const,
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

/** The page shows the result and the error itself, without a toast. */
const silent = { feedback: { mode: "silent" } } as Parameters<
  typeof api.post
>[2];

type Messages = { messages: AgentMessageView[] };
/** The conversation with the lead agent; only the workspace owner has it. */
export const leadChatApi = {
  messages: async () =>
    (await api.get<Messages>(`${url}/lead/messages`)).data,
  send: async (text: string) =>
    (
      await api.post<Messages>(`${url}/lead/messages`, { text }, silent)
    ).data,
};

type Plan = { items: AgentPlanItemView[] };
/** What the lead agent suggests; every decision answers with the whole plan. */
export const leadPlanApi = {
  items: async () => (await api.get<Plan>(`${url}/lead/plan`)).data,
  add: async (line: { title: string; reason: string }) =>
    (await api.post<Plan>(`${url}/lead/plan`, line, silent)).data,
  decide: async (id: string, decision: AgentPlanDecision) =>
    (
      await api.post<Plan>(
        `${url}/lead/plan/${encodeURIComponent(id)}`,
        { decision },
        silent,
      )
    ).data,
};
