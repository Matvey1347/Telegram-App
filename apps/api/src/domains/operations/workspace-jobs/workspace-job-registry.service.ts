import { Injectable } from '@nestjs/common';
import type {
  WorkspaceJobKind,
  WorkspaceJobPhase,
  WorkspaceJobStepFailure,
} from '@telegram-system/shared';

export type WorkspaceJobAccessTarget = {
  workspaceId: string;
  subjectType: string | null;
  subjectId: string | null;
};

/** What a handler may read from its job row. */
export type WorkspaceJobRunTarget = WorkspaceJobAccessTarget & {
  id: string;
  actorUserId: string;
  payload: unknown;
  progressCompleted: number;
  progressTotal: number;
};

/** Both functions are free of `this`, so a handler may destructure them. */
export type WorkspaceJobRunContext = {
  job: WorkspaceJobRunTarget;
  /**
   * Call before every remote call. Rejects with `WorkspaceJobStop` when the
   * job was cancelled, the lease is no longer ours or the process is stopping.
   */
  checkpoint: () => Promise<void>;
  /** Saves progress and renews the lease. `completed` never moves back. */
  progress: (update: {
    phase: WorkspaceJobPhase;
    completed: number;
    failed?: number;
  }) => Promise<void>;
};

export type WorkspaceJobRunResult = {
  status: 'SUCCEEDED' | 'PARTIAL' | 'FAILED';
  failures?: WorkspaceJobStepFailure[];
  errorCode?: string;
};

/** Thrown by `checkpoint`; a handler lets it propagate. */
export class WorkspaceJobStop extends Error {}

/**
 * Port a section implements for its own job kind and registers at module
 * init. This module never imports section code.
 */
export type WorkspaceJobKindDefinition = {
  kind: WorkspaceJobKind;
  /** Section-level access for members other than the job author. */
  authorize(
    userId: string,
    job: WorkspaceJobAccessTarget,
    action: 'view' | 'manage',
  ): Promise<boolean>;
  /**
   * Resumable step function: reads domain records, works out the steps still
   * missing and performs them. It may run again after a restart, so a step
   * that is already done must be skipped, not repeated.
   */
  run(context: WorkspaceJobRunContext): Promise<WorkspaceJobRunResult>;
};

@Injectable()
export class WorkspaceJobRegistry {
  private readonly definitions = new Map<string, WorkspaceJobKindDefinition>();

  register(definition: WorkspaceJobKindDefinition) {
    if (this.definitions.has(definition.kind)) {
      throw new Error(`Job kind ${definition.kind} is already registered`);
    }
    this.definitions.set(definition.kind, definition);
  }

  get(kind: string) {
    return this.definitions.get(kind);
  }

  kinds() {
    return [...this.definitions.keys()];
  }
}
