import { ConflictException } from '@nestjs/common';
import { WorkspaceJobStop } from '../../../operations/workspace-jobs/workspace-job-registry.service';
import { CrmAccountNotReadyHere } from '../telegram-crm-runtime-operations';
import { TelegramLeadRefreshAdmissionService } from './lead-refresh-admission.service';
import {
  TelegramLeadRefreshJob,
  type LeadsRefreshPayload,
} from './lead-refresh-job';

const last = { received: 12, hasMore: false };

/** A job row that keeps its payload, and a transport that reads by source. */
function setup() {
  const scan = jest.fn((_user: string, _id: string, _page: object) =>
    Promise.resolve(last as object),
  );
  const row = {
    payload: {
      sources: ['a', 'b'].map((id) => ({ id, title: `Source ${id}` })),
    } as LeadsRefreshPayload,
  };
  const completed: number[] = [];
  const job = new TelegramLeadRefreshJob({} as never, {} as never);
  const run = (
    checkpoint = () => Promise.resolve(),
    closed: () => void = () => undefined,
  ) =>
    job.run(
      {
        job: {
          actorUserId: 'u1',
          payload: structuredClone(row.payload),
        } as never,
        checkpoint,
        progress: ({ completed: done }) => {
          completed.push(done);
          closed();
          return Promise.resolve();
        },
        keep: (payload) => {
          row.payload = structuredClone(payload) as LeadsRefreshPayload;
        },
      },
      { scan } as never,
    );
  const read = () => scan.mock.calls.map(([, id]) => id);
  return { run, scan, completed, read };
}

describe('TelegramLeadRefreshJob', () => {
  it('reads every source page by page', async () => {
    const h = setup();
    h.scan.mockResolvedValueOnce({
      received: 50,
      hasMore: true,
      nextBeforeId: 100,
    });
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.read()).toEqual(['a', 'a', 'b']);
    expect(h.scan).toHaveBeenNthCalledWith(2, 'u1', 'a', {
      limit: 50,
      beforeId: 100,
    });
    expect(h.completed).toEqual([0, 1, 2]);
  });

  it('stops after ten pages of one source', async () => {
    const h = setup();
    let next = 1000;
    h.scan.mockImplementation((_user, id) =>
      Promise.resolve(
        id === 'a'
          ? { received: 50, hasMore: true, nextBeforeId: next-- }
          : last,
      ),
    );
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.read().filter((id) => id === 'a')).toHaveLength(10);
  });

  it('continues after a restart from the source it stopped at', async () => {
    const h = setup();
    let steps = 1;
    await expect(
      h.run(() =>
        steps-- > 0
          ? Promise.resolve()
          : Promise.reject(new WorkspaceJobStop('shutdown')),
      ),
    ).rejects.toBeInstanceOf(WorkspaceJobStop);
    h.completed.length = 0;
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.read()).toEqual(['a', 'b']);
    expect(h.completed).toEqual([1, 2]);
  });

  it('names a source that was not read and retries only it', async () => {
    const h = setup();
    h.scan.mockRejectedValueOnce(new Error('LEAD_TELEGRAM_TIMEOUT'));
    await expect(h.run()).resolves.toMatchObject({
      status: 'PARTIAL',
      failures: [
        {
          stepKey: 'a',
          title: 'Source a',
          error: { code: 'LEAD_SOURCE_REFRESH_FAILED' },
        },
      ],
    });
    h.scan.mockClear();
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.read()).toEqual(['a']);
  });
});

describe('TelegramLeadRefreshJob after a deploy', () => {
  it.each([
    ['waits for a connection that is not here yet', CrmAccountNotReadyHere],
    ['names the source of a disconnected account', ConflictException],
  ])('%s', async (_name, Refusal) => {
    const h = setup();
    h.scan.mockRejectedValueOnce(
      new Refusal('LEAD_EXISTING_LIVE_ACCOUNT_REQUIRED'),
    );
    let open = false;
    const outcome = await h
      .run(
        () => {
          open = true;
          return Promise.resolve();
        },
        () => (open = false),
      )
      .catch((error: unknown) => error);
    if (Refusal === ConflictException) {
      expect(outcome).toMatchObject({
        status: 'PARTIAL',
        failures: [{ stepKey: 'a' }],
      });
      return;
    }
    // Thrown with no open step: the runner starts the job again later.
    expect(outcome).toBeInstanceOf(CrmAccountNotReadyHere);
    expect(open).toBe(false);
    expect(h.read()).toEqual(['a', 'b']);
    h.scan.mockClear();
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.read()).toEqual(['a']);
  });
});

describe('TelegramLeadRefreshAdmissionService', () => {
  const source = (id: string, rest: object = {}) => ({
    id,
    title: `Source ${id}`,
    accountId: 'account',
    channelId: 'channel',
    monitoringState: 'ACTIVE',
    ...rest,
  });
  function admission(pages: object[][]) {
    const jobs = {
      findReplay: jest.fn().mockResolvedValue(null),
      admit: jest.fn().mockResolvedValue({ job: { id: 'job-1' } }),
    };
    const read = {
      source: () => Promise.resolve(pages[0][0]),
      sources: (_user: string, { cursor = '0' }: { cursor?: string }) =>
        Promise.resolve({
          items: pages[Number(cursor)],
          hasMore: Number(cursor) + 1 < pages.length,
          nextCursor: `${Number(cursor) + 1}`,
        }),
    };
    const service = new TelegramLeadRefreshAdmissionService(
      { access: () => Promise.resolve({ workspaceId: 'w1' }) } as never,
      read as never,
      jobs as never,
    );
    return {
      jobs,
      admit: (id: string | null = null) => service.admit('u1', id, 'key-1'),
    };
  }

  it('takes the sources of every page that can be read', async () => {
    const { jobs, admit } = admission([
      [source('a'), source('off', { monitoringState: 'DISABLED' })],
      [source('lost', { channelId: null }), source('b')],
    ]);
    await admit();
    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: { type: 'LEAD_SOURCES', id: 'w1', title: '' },
        payload: {
          sources: [
            { id: 'a', title: 'Source a' },
            { id: 'b', title: 'Source b' },
          ],
        },
        total: 2,
      }),
    );
  });

  it('takes one source by its id', async () => {
    const { jobs, admit } = admission([[source('a')]]);
    await admit('a');
    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: { type: 'LEAD_SOURCES', id: 'a', title: 'Source a' },
        total: 1,
      }),
    );
  });

  it('refuses when no source can be read', async () => {
    const { jobs, admit } = admission([[source('a', { accountId: null })]]);
    await expect(admit()).rejects.toMatchObject({
      response: { code: 'LEAD_REFRESH_NOTHING_TO_READ' },
    });
    expect(jobs.admit).not.toHaveBeenCalled();
  });
});
