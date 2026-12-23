import { Injectable, type Type } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  AgentReport,
  AgentSubject,
  AiCategory,
} from '@telegram-system/shared';

/** Thrown when the agent was switched off or all agents were stopped while a run was going. */
export class AgentStoppedError extends Error {
  constructor(readonly scope: 'ALL' | 'ONE' | 'RUN') {
    super('AGENT_STOPPED');
  }
}

export type AgentRunTrigger = 'SCHEDULE' | 'MANUAL' | 'ALARM';

export type AgentAsk = <T>(input: {
  instructions: string;
  input: string;
  parse: (reply: unknown) => T;
}) => Promise<T>;

export type AgentRunContext = {
  workspaceId: string;
  /** The workspace owner: an agent never has more rights than the owner. */
  userId: string;
  runId: string;
  subjectKey: string;
  trigger: AgentRunTrigger;
  /** Everything is read and decided, nothing is written. */
  dryRun: boolean;
  now: Date;
  /** One paid model call; its cost is added to the run. */
  ask: AgentAsk;
  /** Call right before writing, inside the same transaction. */
  assertActive: (tx?: Prisma.TransactionClient) => Promise<void>;
  /**
   * Saves the report in the same transaction as the changes it describes, so a crash
   * can leave neither changes without a report nor a report without changes.
   */
  complete: (
    tx: Prisma.TransactionClient,
    result: AgentRunResult,
  ) => Promise<void>;
};

export type AgentRunResult = {
  title: string;
  report: AgentReport;
  /** Nothing worth a message: the report stays on the page. */
  quiet?: boolean;
};

export type AgentRevertInput = {
  workspaceId: string;
  changeId: string;
  userId: string;
};

export interface AgentWorker {
  /** What the schedule goes through, for example the channels with autopilot. */
  subjects(workspaceId: string): Promise<AgentSubject[]>;
  run(context: AgentRunContext): Promise<AgentRunResult>;
  revert?(input: AgentRevertInput): Promise<void>;
}

export type AgentDefinition = {
  key: string;
  name: string;
  description: string;
  category: AiCategory;
  intervalMs: number;
  worker: Type<AgentWorker>;
  /** Reports hold money and clients: only the workspace owner sees them. */
  ownerOnly?: boolean;
};

/** Agents live in their own domains and add themselves here when the application starts. */
@Injectable()
export class AgentRegistry {
  private readonly agents = new Map<string, AgentDefinition>();

  register(definition: AgentDefinition) {
    this.agents.set(definition.key, definition);
  }

  all() {
    return [...this.agents.values()];
  }

  find(key: string) {
    return this.agents.get(key);
  }
}
