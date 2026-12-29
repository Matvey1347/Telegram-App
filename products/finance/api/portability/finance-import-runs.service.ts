import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type {
  ConsumerFinanceImportProgress,
  ConsumerFinanceImportResult,
  ConsumerFinanceImportRun,
} from '@telegram-system/shared';
import { structuredErrorPayload } from '@api/common/http/structured-http-error';

type ImportWork = (
  onProgress: (
    item: ConsumerFinanceImportProgress,
    current: number,
    total: number,
  ) => void,
  signal: AbortSignal,
) => Promise<ConsumerFinanceImportResult>;

type Entry = {
  run: ConsumerFinanceImportRun;
  abort: AbortController;
};

/** The write is one transaction of two minutes at most; the rest is for the exchange rates read before it. */
const RUN_LIMIT_MS = 10 * 60 * 1000;
/** How long the end of an import can still be read by a page that comes back. */
const FINISHED_RUN_TTL_MS = 60 * 60 * 1000;

/**
 * Carries an import on after its request is answered, so a closed page does not break it.
 *
 * The state lives in the memory of the process on purpose. An import writes in one database transaction: a restart rolls it back together with this state, so there is nothing to resume, and a finished import has
 * its receipt in the history. No table, no timer and no idle query are needed.
 */
@Injectable()
export class FinanceImportRunsService {
  private readonly logger = new Logger(FinanceImportRunsService.name);
  private readonly entries = new Map<string, Entry>();

  start(
    profileId: string,
    source: Pick<ConsumerFinanceImportRun, 'mode' | 'fileName'>,
    work: ImportWork,
  ): ConsumerFinanceImportRun {
    this.forgetOldRuns();
    if (this.entries.get(profileId)?.run.state === 'RUNNING') {
      throw new ConflictException({
        code: 'FINANCE_IMPORT_ALREADY_RUNNING',
        message: 'Another Finance import is still running',
      });
    }
    const entry: Entry = {
      run: {
        id: randomUUID(),
        state: 'RUNNING',
        ...source,
        progress: null,
        result: null,
        error: null,
        startedAt: new Date().toISOString(),
        finishedAt: null,
      },
      abort: new AbortController(),
    };
    this.entries.set(profileId, entry);
    void this.carryOut(entry, work);
    return { ...entry.run };
  }

  current(profileId: string): ConsumerFinanceImportRun | null {
    this.forgetOldRuns();
    const entry = this.entries.get(profileId);
    return entry ? { ...entry.run } : null;
  }

  /** Asks the import to stop. One that has already written its data ends as done, not as cancelled. */
  cancel(profileId: string, runId: string): ConsumerFinanceImportRun {
    const entry = this.entries.get(profileId);
    if (entry?.run.id !== runId) {
      throw new NotFoundException({
        code: 'FINANCE_IMPORT_RUN_NOT_FOUND',
        message: 'Finance import run not found',
      });
    }
    entry.abort.abort();
    return { ...entry.run };
  }

  private async carryOut({ run, abort }: Entry, work: ImportWork) {
    let late = false;
    const limit = setTimeout(() => {
      late = true;
      abort.abort();
    }, RUN_LIMIT_MS);
    limit.unref();
    try {
      const result = await work((item, current, total) => {
        if (run.progress && current < run.progress.current) return;
        run.progress = { item, current, total };
      }, abort.signal);
      run.result = result;
      run.state = 'SUCCEEDED';
    } catch (error) {
      if (abort.signal.aborted && !late) {
        run.state = 'CANCELLED';
      } else {
        run.error = this.describe(error);
        run.state = 'FAILED';
      }
    } finally {
      clearTimeout(limit);
      run.finishedAt = new Date().toISOString();
    }
  }

  /** A refusal keeps its reason; the text of any other error may hold data of the person, so it is not shown. */
  private describe(error: unknown): ConsumerFinanceImportRun['error'] {
    const fallback = {
      code: 'FINANCE_IMPORT_FAILED',
      message: 'The import failed. Nothing was changed',
    };
    if (!(error instanceof HttpException)) {
      const { name, code } = (error ?? {}) as { name?: string; code?: string };
      this.logger.error(
        `Finance import failed: ${[name, code].filter(Boolean).join(' ')}`,
      );
      return fallback;
    }
    const { code, message, path } = structuredErrorPayload(
      error,
      fallback.code,
      fallback.message,
    );
    return {
      code,
      message: message ?? fallback.message,
      ...(path ? { path } : {}),
    };
  }

  private forgetOldRuns() {
    const oldest = Date.now() - FINISHED_RUN_TTL_MS;
    for (const [profileId, { run }] of this.entries) {
      if (run.finishedAt && Date.parse(run.finishedAt) < oldest) {
        this.entries.delete(profileId);
      }
    }
  }
}
