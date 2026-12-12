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

/**
 * What a handler reads from its job. There is no progress here on purpose:
 * a resumed handler works out the remaining steps from domain records.
 */
export type WorkspaceJobRunTarget = WorkspaceJobAccessTarget & {
  id: string;
  actorUserId: string;
  payload: unknown;
  progressTotal: number;
  deadlineAt: Date | null;
  attemptCount: number;
};

/** Both functions are free of `this`, so a handler may destructure them. */
export type WorkspaceJobRunContext = {
  job: WorkspaceJobRunTarget;
  /**
   * Call before every remote call. Rejects with `WorkspaceJobStop` when the
   * job was cancelled, the lease is not ours or could not be confirmed, or
   * the process is stopping.
   */
  checkpoint: () => Promise<void>;
  /**
   * Reports a finished step. `completed` never moves back. It does not
   * reject when the write fails: the step has already happened.
   */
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

/**
 * `cancel` and `shutdown` forbid the next step; `lease` means another
 * executor owns the job; `infra` means the lease could not be confirmed.
 */
export type WorkspaceJobStopReason =
  | 'cancel'
  | 'shutdown'
  | 'lease'
  | 'infra'
  | 'closed';

/**
 * Thrown by `checkpoint`. A handler never swallows it: a `catch` around a
 * step that records the failure of one channel must rethrow this error.
 */
export class WorkspaceJobStop extends Error {
  constructor(readonly reason: WorkspaceJobStopReason) {
    super(`Workspace job stopped: ${reason}`);
  }
}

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
   * missing and performs them. It may run again after a restart or a retry,
   * so a step that is already done must be skipped, not repeated.
   *
   * A remote call is wrapped by the handler itself: a refusal or an uncertain
   * outcome is recorded as the failure of that step and reported in the
   * result. An error that escapes `run` between `checkpoint` and `progress`
   * fails the whole job as `WORKSPACE_JOB_STEP_UNCERTAIN`; an error outside
   * a step makes the job run again after a pause.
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
