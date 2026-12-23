/** Agents that work on their own schedule inside a workspace. */
export type AgentReportSection = { title: string; items: string[] };
export type AgentReport = {
  /** One or two sentences: what happened and what the agent did about it. */
  summary: string;
  sections: AgentReportSection[];
  /** Set by the lead agent: a weekly report, an alarm, or a check that found nothing new. */
  kind?: "WEEKLY" | "ALARM" | "QUIET";
  /** Alarms already told about, so the next check does not repeat them. */
  signals?: string[];
};
export type AgentRunStatus =
  | "QUEUED"
  | "RUNNING"
  | "SUCCEEDED"
  | "FAILED"
  | "STOPPED";
export type AgentRunView = {
  id: string;
  agentKey: string;
  subjectKey: string;
  trigger: "SCHEDULE" | "MANUAL" | "ALARM";
  dryRun: boolean;
  status: AgentRunStatus;
  errorCode: string | null;
  title: string;
  report: AgentReport | null;
  cost: string;
  createdAt: string;
  completedAt: string | null;
};
export type AgentChangeView = {
  id: string;
  runId: string;
  agentKey: string;
  subjectKey: string;
  subjectTitle: string;
  kind: string;
  title: string;
  reason: string;
  evidence: string[];
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  status: "TESTING" | "KEPT" | "REVERTED";
  outcome: string | null;
  createdAt: string;
  decidedAt: string | null;
};
export type AgentSubject = { key: string; title: string };
export type AgentView = {
  key: string;
  name: string;
  description: string;
  enabled: boolean;
  running: boolean;
  nextRunAt: string | null;
  monthCost: string;
  subjects: AgentSubject[];
  runs: AgentRunView[];
  changes: AgentChangeView[];
};
export type AgentsOverview = {
  canManage: boolean;
  stopped: boolean;
  agents: AgentView[];
};
