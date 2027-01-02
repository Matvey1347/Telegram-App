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
/** A channel that publishes by itself. */
export type AutopilotView = {
  channelId: string;
  title: string;
  running: boolean;
  /** The last run did not work out. */
  failed: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
};
/** Where agent reports go: OFF keeps the usual delivery, CHANGED means another group is connected now. */
export type AgentReportGroupView = {
  connected: { chatId: string; title: string | null } | null;
  state: "OFF" | "ON" | "CHANGED";
  /** The last message to the group failed at this time. */
  failedAt: string | null;
};
export type AgentsOverview = {
  canManage: boolean;
  stopped: boolean;
  /** Whether a manager can stop any agent, including one whose details are private. */
  anyActive?: boolean;
  agents: AgentView[];
  autopilots: AutopilotView[];
  /** Only for the workspace owner. */
  reportGroup?: AgentReportGroupView;
};
/** What the lead agent offers to do. Nothing happens until the owner presses the button. */
export type AgentProposal = {
  type: "RUN" | "PREVIEW" | "ENABLE" | "DISABLE";
  agentKey: string;
  agentName: string;
  /** null: everywhere the agent works. */
  subjectKey: string | null;
  subjectTitle: string | null;
};
export type AgentMessageView = {
  id: string;
  author: "OWNER" | "AGENT";
  text: string;
  /** Numbers the answer rests on. */
  facts: string[];
  proposal: AgentProposal | AgentPlanProposal | null;
  createdAt: string;
};
/** One line of the lead agent's plan. The owner agrees or declines. */
export type AgentPlanItemView = {
  id: string;
  kind: "DECISION" | "THEORY";
  title: string;
  reason: string;
  /** Numbers the suggestion rests on. */
  evidence: string[];
  /** Starts when the owner agrees; null when a person does the work. */
  command:
    | (AgentProposal & {
        type: "RUN";
        /** Keys of the troubles it answers: declining it declines only these. */
        signals?: string[];
      })
    | null;
  status: "PROPOSED" | "ACCEPTED" | "REJECTED" | "DONE";
  createdAt: string;
  decidedAt: string | null;
};
export type AgentPlanDecision = "ACCEPT" | "REJECT" | "DONE";
/** What the lead agent offers to do with the plan while talking about it. */
export type AgentPlanProposal =
  | { type: "PLAN_ADD"; title: string; reason: string }
  | {
      type: "PLAN_ACCEPT" | "PLAN_REJECT" | "PLAN_DONE";
      itemId: string;
      title: string;
      /** Agreeing with this line also starts an agent. */
      starts: boolean;
    };
