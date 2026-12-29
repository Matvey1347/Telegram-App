import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { WorkspaceJobStop } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramFileImportAdmissionService } from './telegram-file-import-admission.service';
import {
  TelegramFileImportJob,
  type FileImportKind,
  type FileImportPayload,
} from './telegram-file-import-job';

const POSTS = 'posts.import_posts';
const GROUPS = 'posts.import_groups';
const file = (...titles: string[]): FileImportPayload => ({
  postGroupId: 'g1',
  posts: titles.map((title) => ({ title, value: { title } })),
});
const groupFile = (...titles: string[]): FileImportPayload => ({
  groups: titles.map((title) => ({ title, value: { title } })),
});

function setup(kind: FileImportKind, payload: FileImportPayload) {
  const authorize = jest.fn().mockResolvedValue(undefined);
  const importPost = jest.fn((row: { title?: unknown }, _group: unknown) =>
    Promise.resolve({ index: 0, status: 'created', post: row } as never),
  );
  const createGroup = jest.fn().mockResolvedValue({ id: 'group' });
  const keep = jest.fn();
  const progress = jest.fn().mockResolvedValue(undefined);
  const checkpoint = jest.fn().mockResolvedValue(undefined);
  const none = {} as never;
  const run = () =>
    new TelegramFileImportJob(none, none, none).run(
      kind,
      {
        job: { id: 'j1', payload, actorUserId: 'u1', subjectId: 'c1' } as never,
        checkpoint,
        progress,
        keep,
      },
      { authorize, importPost, createGroup },
    );
  return {
    run,
    payload,
    authorize,
    importPost,
    createGroup,
    keep,
    progress,
    checkpoint,
  };
}

/** The handler of a kind as the registry gets it. */
function registered(kind: FileImportKind, payload: unknown, granted: string[]) {
  const register = jest.fn();
  const access = {
    can: (_user: string, permission: string) =>
      Promise.resolve(granted.includes(permission)),
  };
  const findFirst = jest.fn().mockResolvedValue({ payload });
  new TelegramFileImportJob(
    { workspaceJob: { findFirst } } as never,
    { register } as never,
    {
      registerRequestByContextId: jest.fn(),
      resolve: () => Promise.resolve(access),
    } as never,
  ).onModuleInit();
  const handler = register.mock.calls
    .map(([value]) => value)
    .find((value) => value.kind === kind);
  return { handler, findFirst };
}

describe('TelegramFileImportJob', () => {
  it('imports the posts in order and marks each one that is done', async () => {
    const h = setup(POSTS, file('A', 'B'));
    expect(await h.run()).toEqual({ status: 'SUCCEEDED' });
    expect(h.importPost.mock.calls).toEqual([
      [{ title: 'A' }, 'g1'],
      [{ title: 'B' }, 'g1'],
    ]);
    expect(h.progress.mock.calls.map(([{ completed }]) => completed)).toEqual([
      0, 1, 2,
    ]);
    expect(h.keep).toHaveBeenLastCalledWith({
      postGroupId: 'g1',
      posts: [
        { title: 'A', value: { title: 'A' }, done: true },
        { title: 'B', value: { title: 'B' }, done: true },
      ],
    });
  });

  it('names the rows that failed and takes only them on a repeat', async () => {
    const h = setup(POSTS, file('A', 'B', 'C', 'D'));
    h.importPost.mockImplementation((row) =>
      Promise.resolve(
        (row.title === 'B'
          ? {
              index: 0,
              status: 'scheduleFailed',
              error: 'Too late',
              errorCode: 'TELEGRAM_POST_SCHEDULE_IN_PAST',
            }
          : row.title === 'C'
            ? {
                index: 0,
                status: 'skipped',
                error: 'Image URLs must be strings',
                errorCode: 'TELEGRAM_POST_IMPORT_ROW_INVALID',
                errorParams: { row: 1 },
              }
            : { index: 0, status: 'alreadyExists', post: {} }) as never,
      ),
    );
    const result = await h.run();
    expect(result.status).toBe('PARTIAL');
    expect(result.failures).toMatchObject([
      {
        stepKey: '1',
        title: 'B',
        error: { code: 'TELEGRAM_POST_SCHEDULE_IN_PAST' },
      },
      {
        stepKey: '2',
        title: 'C',
        // The row of the file, not of the one-row request.
        error: { code: 'TELEGRAM_POST_IMPORT_ROW_INVALID', params: { row: 3 } },
      },
    ]);
    h.importPost.mockClear();
    h.importPost.mockResolvedValue({ status: 'scheduled' } as never);
    expect(await h.run()).toEqual({ status: 'SUCCEEDED' });
    expect(h.importPost.mock.calls.map(([row]) => row.title)).toEqual([
      'B',
      'C',
    ]);
  });

  it('gives a group the same ID on every run', async () => {
    const h = setup(GROUPS, groupFile('A', 'B'));
    h.createGroup.mockRejectedValueOnce(
      new NotFoundException({
        code: 'TELEGRAM_CHANNEL_NOT_FOUND',
        message: 'Gone',
      }),
    );
    expect(await h.run()).toMatchObject({
      status: 'PARTIAL',
      failures: [
        { stepKey: '0', error: { code: 'TELEGRAM_CHANNEL_NOT_FOUND' } },
      ],
    });
    await h.run();
    const ids = h.createGroup.mock.calls.map(([{ title }, id]) => [title, id]);
    expect(ids).toEqual([
      ['A', expect.stringMatching(/^c[0-9a-f]{24}$/)],
      ['B', expect.any(String)],
      ids[0],
    ]);
    expect(ids[1][1]).not.toBe(ids[0][1]);
  });

  it('stops between rows without calling the stop a failure of a row', async () => {
    const h = setup(POSTS, file('A', 'B'));
    h.checkpoint
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new WorkspaceJobStop('cancel'));
    await expect(h.run()).rejects.toBeInstanceOf(WorkspaceJobStop);
    expect(h.importPost).toHaveBeenCalledTimes(1);
  });

  it('asks for the rights of the author again', async () => {
    const payload = groupFile('A');
    payload.groups![0].value.postIds = ['p1'];
    const h = setup(GROUPS, payload);
    h.authorize.mockImplementation((permission: string) =>
      permission === 'posts.editAny'
        ? Promise.reject(
            new ForbiddenException({
              code: 'WORKSPACE_PERMISSION_DENIED',
              message: 'No',
            }),
          )
        : Promise.resolve(),
    );
    expect(await h.run()).toEqual({
      status: 'FAILED',
      errorCode: 'WORKSPACE_PERMISSION_DENIED',
    });
    expect(h.createGroup).not.toHaveBeenCalled();
  });

  it('lets only someone with the rights of the rows repeat the import', async () => {
    const withPosts = { groups: [{ title: 'A', value: { postIds: ['p1'] } }] };
    const target = { id: 'j1', workspaceId: 'w1' };
    const creator = registered(GROUPS, withPosts, [
      'posts.view',
      'posts.create',
    ]);
    expect(await creator.handler.authorize('u2', target, 'view')).toBe(true);
    expect(creator.findFirst).not.toHaveBeenCalled();
    expect(await creator.handler.authorize('u2', target, 'manage')).toBe(false);
    const editor = registered(GROUPS, withPosts, [
      'posts.create',
      'posts.editAny',
    ]);
    expect(await editor.handler.authorize('u2', target, 'manage')).toBe(true);
  });

  it('keeps the places of the finished rows as the outcome', async () => {
    const payload = file('A', 'B', 'C');
    payload.posts![0].done = true;
    payload.posts![2].done = true;
    const { handler } = registered(POSTS, payload, []);
    expect(await handler.result({ payload })).toEqual({ done: [0, 2] });
  });
});

describe('TelegramFileImportAdmissionService', () => {
  const soon = new Date(Date.now() + 3_600_000).toISOString();
  const make = (found = true) => {
    const jobs = {
      findReplay: jest.fn().mockResolvedValue(null),
      admit: jest.fn().mockResolvedValue({ job: { id: 'j1' } }),
    };
    const findFirst = jest.fn().mockResolvedValue(null);
    const count = jest.fn().mockResolvedValue(found ? 1 : 0);
    const service = new TelegramFileImportAdmissionService(
      {
        telegramChannel: {
          findFirst: () => Promise.resolve({ id: 'c1', title: 'Channel' }),
        },
        postGroup: { count },
        workspaceJob: { findFirst },
      } as never,
      { resolveWorkspaceIdForUser: () => Promise.resolve('w1') } as never,
      jobs as never,
    );
    return { service, jobs, findFirst };
  };
  const rows = [
    { title: ' A ', scheduledAt: soon },
    { title: 7, scheduledAt: '2020-01-01T00:00:00.000Z' },
  ];

  it('accepts the whole file and names the nearest publication', async () => {
    const { service, jobs } = make();
    await service.posts('u1', 'c1', { postGroupId: ' g1 ', rows }, 'key-12345');
    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: POSTS,
        subject: { type: 'TELEGRAM_CHANNEL', id: 'c1', title: 'Channel' },
        total: 2,
        deadlineAt: new Date(soon),
        payload: {
          postGroupId: 'g1',
          posts: [
            { title: 'A', value: rows[0] },
            { title: '#2', value: rows[1] },
          ],
        },
      }),
    );
  });

  it('refuses a group of another channel before the job', async () => {
    const { service, jobs } = make(false);
    await expect(
      service.posts('u1', 'c1', { postGroupId: 'g1', rows }, undefined),
    ).rejects.toThrow(NotFoundException);
    expect(jobs.admit).not.toHaveBeenCalled();
  });

  it('answers a repeat of the request with the first job', async () => {
    const { service, jobs } = make(false);
    const replay = { job: { id: 'j0' } };
    jobs.findReplay.mockResolvedValue(replay);
    const again = service.groups('u1', 'c1', { groups: [{ title: 'A' }] }, 'k');
    expect(await again).toBe(replay);
    expect(jobs.admit).not.toHaveBeenCalled();
  });

  it('returns the outcome only of an import of this channel', async () => {
    const { service, findFirst } = make();
    await expect(service.outcome('u1', 'c1', 'j1')).rejects.toThrow(
      NotFoundException,
    );
    findFirst.mockResolvedValue({ result: { done: [0] } });
    expect(await service.outcome('u1', 'c1', 'j1')).toEqual({ done: [0] });
    expect(findFirst).toHaveBeenLastCalledWith({
      where: {
        id: 'j1',
        workspaceId: 'w1',
        kind: { in: [POSTS, GROUPS] },
        subjectId: 'c1',
        finishedAt: { not: null },
      },
      select: { result: true },
    });
  });
});
