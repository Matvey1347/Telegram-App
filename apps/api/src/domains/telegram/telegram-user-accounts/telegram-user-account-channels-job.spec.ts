import { WorkspaceJobStop } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramUserAccountChannelsAdmissionService } from './telegram-user-account-channels-admission.service';
import {
  TelegramUserAccountChannelsJob,
  type AccountChannelsPayload,
} from './telegram-user-account-channels-job';

/** A job row that keeps its payload, and an account that answers by channel. */
function setup() {
  const answers = new Map<string, unknown>();
  const access = {
    memberId: 'member-1',
    isOwner: false,
    permissionKeys: ['mtproto.manageOwn'],
  };
  const importChannels = jest.fn(
    (
      _user: string,
      _account: string,
      dto: { channels: { telegramChannelId: string }[] },
    ) => {
      const id = dto.channels[0].telegramChannelId;
      const answer = answers.get(id) ?? { success: true, channels: [{ id }] };
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve(answer);
    },
  );
  const row = {
    payload: {
      channels: ['a', 'b', 'c'].map((id) => ({
        item: { telegramChannelId: id },
        title: `Channel ${id}`,
      })),
    } as AccountChannelsPayload,
  };
  const completed: number[] = [];
  const job = new TelegramUserAccountChannelsJob(
    {} as never,
    {
      registerRequestByContextId: jest.fn(),
      resolve: () =>
        Promise.resolve({ context: () => Promise.resolve(access) }),
    } as never,
    {
      telegramUserAccountIntegration: {
        findFirst: () => Promise.resolve({ assignedMemberId: 'member-1' }),
      },
    } as never,
  );
  const run = (checkpoint = () => Promise.resolve()) =>
    job.run(
      {
        job: {
          id: 'job-1',
          workspaceId: 'w1',
          actorUserId: 'u1',
          subjectId: 'account-1',
          payload: structuredClone(row.payload),
        } as never,
        checkpoint,
        progress: ({ completed: done }) => {
          completed.push(done);
          return Promise.resolve();
        },
        keep: (payload) => {
          row.payload = structuredClone(payload) as AccountChannelsPayload;
        },
      },
      { importChannels } as never,
    );
  const taken = () =>
    importChannels.mock.calls.map(
      ([, , dto]) => dto.channels[0].telegramChannelId,
    );
  return { run, answers, access, importChannels, completed, taken };
}

describe('TelegramUserAccountChannelsJob', () => {
  it('adds the chosen channels one after another', async () => {
    const h = setup();
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.importChannels).toHaveBeenCalledWith(
      'u1',
      'account-1',
      { channels: [{ telegramChannelId: 'a' }] },
      undefined,
      expect.any(Object),
    );
    expect(h.taken()).toEqual(['a', 'b', 'c']);
    expect(h.completed).toEqual([0, 1, 2, 3]);
  });

  it('continues after a restart from the channel it stopped at', async () => {
    const h = setup();
    let steps = 2;
    await expect(
      h.run(() =>
        steps-- > 0
          ? Promise.resolve()
          : Promise.reject(new WorkspaceJobStop('shutdown')),
      ),
    ).rejects.toBeInstanceOf(WorkspaceJobStop);

    h.completed.length = 0;
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.taken()).toEqual(['a', 'b', 'c']);
    expect(h.completed).toEqual([2, 3]);
  });

  it('names what was not added and retries only that', async () => {
    const h = setup();
    h.answers.set('a', new Error('no connection'));
    h.answers.set('b', { success: true, channels: [] });
    await expect(h.run()).resolves.toMatchObject({
      status: 'PARTIAL',
      failures: [
        {
          stepKey: 'a',
          title: 'Channel a',
          error: { code: 'TELEGRAM_CHANNEL_IMPORT_FAILED' },
        },
        {
          stepKey: 'b',
          error: { code: 'TELEGRAM_CHANNEL_IMPORT_NOT_FOUND' },
        },
      ],
    });

    h.answers.clear();
    h.importChannels.mockClear();
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.taken()).toEqual(['a', 'b']);
  });

  it('says that the account is not connected', async () => {
    const h = setup();
    for (const id of ['a', 'b', 'c'])
      h.answers.set(id, { success: false, message: 'Connect', channels: [] });
    await expect(h.run()).resolves.toMatchObject({
      status: 'FAILED',
      errorCode: 'TELEGRAM_ACCOUNT_NOT_CONNECTED',
    });
  });

  it('adds nothing for a member who may not manage this account', async () => {
    const h = setup();
    h.access.memberId = 'member-2';
    await expect(h.run()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'FORBIDDEN',
    });
    expect(h.importChannels).not.toHaveBeenCalled();
  });
});

describe('TelegramUserAccountChannelsAdmissionService', () => {
  function admission(
    account: object | null = { label: 'Work', username: 'w' },
  ) {
    const jobs = {
      findReplay: jest.fn().mockResolvedValue(null),
      admit: jest.fn().mockResolvedValue({ job: { id: 'job-1' } }),
    };
    const service = new TelegramUserAccountChannelsAdmissionService(
      {
        telegramUserAccountIntegration: {
          findFirst: () => Promise.resolve(account),
        },
      } as never,
      { resolveWorkspaceIdForUser: () => Promise.resolve('w1') } as never,
      jobs as never,
    );
    const admit = () =>
      service.admit(
        'u1',
        'account-1',
        {
          channels: [
            { telegramChannelId: 'a', title: 'Channel a' },
            { telegramChannelId: 'a', title: 'Channel a' },
            { telegramChannelId: 'b' },
          ],
        },
        'key-1',
      );
    return { jobs, admit };
  }

  it('accepts every channel once, with its name', async () => {
    const { jobs, admit } = admission();
    await admit();
    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'channels.import_account',
        idempotencyKey: 'key-1',
        subject: {
          type: 'TELEGRAM_USER_ACCOUNT',
          id: 'account-1',
          title: '@w',
        },
        payload: {
          channels: [
            { item: { telegramChannelId: 'a' }, title: 'Channel a' },
            { item: { telegramChannelId: 'b' }, title: 'b' },
          ],
        },
        total: 2,
      }),
    );
  });

  it('refuses an account of another workspace', async () => {
    const { jobs, admit } = admission(null);
    await expect(admit()).rejects.toMatchObject({ status: 404 });
    expect(jobs.admit).not.toHaveBeenCalled();
  });
});
