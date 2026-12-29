import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  WorkspaceJobKind,
  WorkspaceJobPhase,
  WorkspaceJobStepFailure,
} from '@telegram-system/shared';

export type WorkspaceJobAccessTarget = {
  /** For a section whose rights depend on what the job holds. */
  id: string;
  workspaceId: string;
  /** For a section that lets the author do more than other members. */
  actorUserId: string;
  subjectType: string | null;
  subjectId: string | null;
};

/** What the results of the steps are worked out from. */
export type WorkspaceJobResultTarget = Pick<
  WorkspaceJobAccessTarget,
  'workspaceId' | 'subjectId'
> & { payload: unknown };

/**
 * What a handler reads from its job. There is no progress here on purpose:
 * a resumed handler works out the remaining steps from domain records.
 */
export type WorkspaceJobRunTarget = WorkspaceJobAccessTarget & {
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

/** The full context; most handlers need no more than the part above. */
export type WorkspaceJobKeepingContext = WorkspaceJobRunContext & {
  /**
   * For a job whose steps leave no trace in domain records. Replaces the
   * payload with one that says which steps are done; the next run reads it
   * from `job.payload`. Written together with the progress, at most a second
   * later, so a crash may still lose the last step: it must be safe to repeat.
   */
  keep: (payload: Prisma.InputJsonValue) => void;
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
  /**
   * Reads that may take an hour and have no post time. All such kinds share
   * one place, so they never hold back jobs that schedule publications.
   */
  background?: true;
  /** Section-level access. The author is asked about `manage` only. */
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
  run(context: WorkspaceJobKeepingContext): Promise<WorkspaceJobRunResult>;
  /**
   * Outcome of each step, read from domain records and kept with the final
   * status. `failures` is what `run` reported, or `null` when the job ended
   * without its answer (a cancel, a crash): a step the records do not confirm
   * may then have happened all the same.
   */
  result?(
    job: WorkspaceJobResultTarget,
    failures: WorkspaceJobStepFailure[] | null,
  ): Promise<Prisma.InputJsonValue>;
  /**
   * For a kind whose item is also changed by requests outside a job. Runs
   * `activate` — the one write that makes a job of the item active — inside
   * the section's own transaction, where the section refuses while such a
   * request is at work. The write must use the given client: only then does
   * it end with the transaction that excludes the request.
   */
  exclusive?<T>(
    item: { workspaceId: string; subjectId: string },
    activate: (db: WorkspaceJobWriter) => Promise<T>,
  ): Promise<T>;
};

export type WorkspaceJobWriter = Pick<Prisma.TransactionClient, 'workspaceJob'>;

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

  isBackground(kind: string) {
    return Boolean(this.definitions.get(kind)?.background);
  }

  /**
   * Runs the write that makes a job active. A kind whose item is also changed
   * by requests outside a job runs it in its own transaction, so that the job
   * and such a request cannot both pass. The answer comes after the commit.
   */
  activate<T>(
    job: { kind: string; workspaceId: string; subjectId?: string | null },
    plain: WorkspaceJobWriter,
    write: (db: WorkspaceJobWriter) => Promise<T>,
  ): Promise<T> {
    const definition = this.get(job.kind);
    const { workspaceId, subjectId } = job;
    return definition?.exclusive && subjectId
      ? definition.exclusive({ workspaceId, subjectId }, write)
      : write(plain);
  }
}
