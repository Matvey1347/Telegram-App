import { BadRequestException } from '@nestjs/common';
import type {
  ConsumerFinanceImportProgress,
  ConsumerFinanceImportResult,
} from '@telegram-system/shared';
import { FinanceImportRunsService } from '@consumer-finance/api/portability/finance-import-runs.service';

const source = { mode: 'ADD' as const, fileName: 'finance.json' };
const result: ConsumerFinanceImportResult = {
  importId: 'import-1',
  duplicate: false,
  imported: 3,
  counts: {},
  warnings: [],
};
const step = (
  section: ConsumerFinanceImportProgress['section'],
): ConsumerFinanceImportProgress => ({
  phase: 'IMPORTING',
  section,
  processed: 1,
  total: 1,
});
const settled = () => new Promise(setImmediate);

/** An import the test moves by hand. */
function controlled(runs: FinanceImportRunsService, profileId = 'profile-1') {
  let report!: Parameters<Parameters<typeof runs.start>[2]>[0];
  let signal!: AbortSignal;
  let resolve!: (value: ConsumerFinanceImportResult) => void;
  let reject!: (reason: unknown) => void;
  const run = runs.start(profileId, source, (onProgress, abort) => {
    report = onProgress;
    signal = abort;
    return new Promise((yes, no) => {
      resolve = yes;
      reject = no;
    });
  });
  return { run, report, signal, resolve, reject };
}

describe('FinanceImportRunsService', () => {
  afterEach(() => jest.useRealTimers());

  it('never shows less progress than before', () => {
    const runs = new FinanceImportRunsService();
    const { report } = controlled(runs);
    report(step('transactions'), 4, 15);
    report(step('accounts'), 2, 15);
    expect(runs.current('profile-1')?.progress).toMatchObject({
      item: { section: 'transactions' },
      current: 4,
    });
  });

  it('keeps one import of a profile at a time and does not mix profiles', async () => {
    const runs = new FinanceImportRunsService();
    const first = controlled(runs);
    expect(() => controlled(runs)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'FINANCE_IMPORT_ALREADY_RUNNING',
        }) as object,
      }),
    );
    const other = controlled(runs, 'profile-2');
    expect(runs.current('profile-2')?.id).toBe(other.run.id);

    first.resolve(result);
    await settled();
    expect(controlled(runs).run.id).not.toBe(first.run.id);
  });

  it('stops only the named import of the same profile', async () => {
    const runs = new FinanceImportRunsService();
    const { run, signal, reject } = controlled(runs);
    expect(() => runs.cancel('profile-2', run.id)).toThrow();
    expect(() => runs.cancel('profile-1', 'another-run')).toThrow();
    expect(signal.aborted).toBe(false);

    runs.cancel('profile-1', run.id);
    expect(signal.aborted).toBe(true);
    reject(new Error('Import cancelled'));
    await settled();
    expect(runs.current('profile-1')).toMatchObject({
      state: 'CANCELLED',
      error: null,
    });
  });

  it('calls an import done when the stop came after its data was written', async () => {
    const runs = new FinanceImportRunsService();
    const { run, resolve } = controlled(runs);
    runs.cancel('profile-1', run.id);
    resolve(result);
    await settled();
    expect(runs.current('profile-1')).toMatchObject({
      state: 'SUCCEEDED',
      result,
    });
  });

  it('tells the reason of a refusal and hides the text of any other error', async () => {
    const runs = new FinanceImportRunsService();
    const log = jest.spyOn(runs['logger'], 'error').mockImplementation();
    const refused = controlled(runs);
    refused.reject(
      new BadRequestException({
        code: 'FINANCE_IMPORT_INVALID',
        message: 'Bad amount',
        path: 'data.transactions[1].amount',
      }),
    );
    await settled();
    expect(runs.current('profile-1')).toMatchObject({
      state: 'FAILED',
      error: {
        code: 'FINANCE_IMPORT_INVALID',
        message: 'Bad amount',
        path: 'data.transactions[1].amount',
      },
    });
    expect(log).not.toHaveBeenCalled();

    controlled(runs).reject(new Error('row of Jane Roe'));
    await settled();
    expect(runs.current('profile-1')?.error?.code).toBe(
      'FINANCE_IMPORT_FAILED',
    );
    expect(
      JSON.stringify([runs.current('profile-1'), log.mock.calls]),
    ).not.toContain('Jane');
  });

  it('stops an import that hangs, so the next one can start', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    const runs = new FinanceImportRunsService();
    jest.spyOn(runs['logger'], 'error').mockImplementation();
    const { signal, reject } = controlled(runs);
    jest.advanceTimersByTime(10 * 60 * 1000);
    expect(signal.aborted).toBe(true);
    reject(new Error('Import cancelled'));
    await settled();
    expect(runs.current('profile-1')?.state).toBe('FAILED');
  });

  it('forgets a finished import after an hour but never a running one', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    const runs = new FinanceImportRunsService();
    const done = controlled(runs);
    controlled(runs, 'profile-2');
    done.resolve(result);
    await settled();
    jest.advanceTimersByTime(61 * 60 * 1000);
    expect(runs.current('profile-1')).toBeNull();
    expect(runs.current('profile-2')?.state).toBe('RUNNING');
  });
});
