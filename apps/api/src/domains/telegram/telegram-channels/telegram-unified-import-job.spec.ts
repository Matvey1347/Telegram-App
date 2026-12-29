import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { TelegramUnifiedImportManifest } from '@telegram-system/shared';
import { WorkspaceJobStop } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramUnifiedImportAdmissionService } from './telegram-unified-import-admission.service';
import { TelegramUnifiedImportJob } from './telegram-unified-import-job';
import { TelegramUnifiedImportService } from './telegram-unified-import.service';

const SOON = '2100-01-01T10:00:00.000Z';
const manifest = (): TelegramUnifiedImportManifest => ({
  version: 1,
  groups: [{ ref: 'g', action: 'CREATE', title: 'Group' }],
  hypotheses: [{ ref: 'h', action: 'CREATE', value: { name: 'Idea' } }],
  posts: [
    {
      ref: 'p1',
      action: 'CREATE',
      title: 'One',
      groupRef: 'g',
      hypothesisRefs: ['h'],
    },
    { ref: 'p2', action: 'CREATE', title: 'Two', groupRef: 'g' },
  ],
  schedule: [{ postRef: 'p1', scheduledAt: SOON, placementMode: 'CUSTOM' }],
  delete: { posts: [{ id: 'old' }] },
});

/** The real import over records in memory, and a job row that keeps its payload. */
function setup() {
  const made = { groups: new Map(), hypotheses: new Map(), posts: new Map() };
  const make = (kind: keyof typeof made, key = `new-${made[kind].size}`) => {
    if (!made[kind].has(key)) made[kind].set(key, { id: key });
    return Promise.resolve({ id: key });
  };
  const post = { status: 'DRAFT', scheduledAt: null as Date | null };
  let old = true;
  const calls = {
    group: jest.fn((_u: string, _dto: unknown, id?: string) =>
      make('groups', id),
    ),
    hypothesis: jest.fn((_u: string, _c: string, _dto: unknown, id?: string) =>
      make('hypotheses', id),
    ),
    post: jest.fn(
      (
        _u: string,
        _c: string,
        _dto: { title: string },
        options: { sourceKey?: string },
      ) => make('posts', options.sourceKey),
    ),
    schedule: jest.fn(
      (_u: string, _c: string, _id: string, dto: { scheduledAt: string }) => {
        Object.assign(post, {
          status: 'SCHEDULED',
          scheduledAt: new Date(dto.scheduledAt),
        });
        return Promise.resolve();
      },
    ),
    remove: jest.fn(() => {
      if (!old) return Promise.reject(new NotFoundException('gone'));
      old = false;
      return Promise.resolve();
    }),
  };
  const none = {} as never;
  const imports = new TelegramUnifiedImportService(
    {
      telegramManagedPost: { findFirst: () => Promise.resolve({ ...post }) },
      icon: {
        findFirst: () => Promise.resolve({ id: 'icon' }),
        create: () => Promise.resolve({ id: 'icon' }),
      },
    } as never,
    { resolveWorkspaceIdForUser: () => Promise.resolve('w1') } as never,
    { createPostGroup: calls.group } as never,
    { createManagedPost: calls.post } as never,
    none,
    { deleteManagedPost: calls.remove } as never,
    { scheduleManagedPost: calls.schedule } as never,
    {
      create: calls.hypothesis,
      setPostHypotheses: () => Promise.resolve(),
    } as never,
  );
  const row = { payload: { manifest: manifest() }, attemptCount: 0 };
  const completed: number[] = [];
  const run = async ({
    checkpoint = () => Promise.resolve(),
    authorize = () => Promise.resolve(),
    saves = true,
  }: {
    checkpoint?: () => Promise<void>;
    authorize?: (permission: string) => Promise<void>;
    /** `false`: the process dies before the payload is written. */
    saves?: boolean;
  } = {}) => {
    row.attemptCount += 1;
    return new TelegramUnifiedImportJob(none, none, none).run(
      {
        job: {
          id: 'job-1',
          actorUserId: 'u1',
          subjectId: 'c1',
          ...row,
          payload: structuredClone(row.payload),
        } as never,
        checkpoint,
        progress: ({ completed: done }) => {
          completed.push(done);
          return Promise.resolve();
        },
        keep: (payload) => {
          if (saves) row.payload = payload as never;
        },
      },
      { imports, authorize },
    );
  };
  const stopAfter = (steps: number) => () =>
    steps-- > 0
      ? Promise.resolve()
      : Promise.reject(new WorkspaceJobStop('shutdown'));
  return { run, row, made, calls, completed, stopAfter };
}

describe('TelegramUnifiedImportJob', () => {
  it('leaves the file with the marks of its last run', async () => {
    const register = jest.fn();
    new TelegramUnifiedImportJob(
      {} as never,
      { register } as never,
      {} as never,
    ).onModuleInit();
    const { result } = register.mock.calls[0][0] as {
      result: (job: { payload: unknown }) => Promise<unknown>;
    };
    const h = setup();
    await h.run();
    expect(await result({ payload: h.row.payload })).toMatchObject({
      manifest: { groups: [{ ref: 'g', imported: true }] },
    });
  });

  it('carries out every row and reports each one', async () => {
    const h = setup();
    expect(await h.run()).toEqual({ status: 'SUCCEEDED' });
    expect(h.completed).toEqual([1, 2, 3, 4, 5, 6]);
    expect([h.made.groups.size, h.made.posts.size]).toEqual([1, 2]);
  });

  it('continues after a restart without repeating a finished row', async () => {
    const h = setup();
    await expect(h.run({ checkpoint: h.stopAfter(3) })).rejects.toThrow(
      WorkspaceJobStop,
    );
    expect(await h.run()).toEqual({ status: 'SUCCEEDED' });
    expect(h.calls.group).toHaveBeenCalledTimes(1);
    expect(h.calls.hypothesis).toHaveBeenCalledTimes(1);
    expect(h.calls.post.mock.calls.map(([, , dto]) => dto.title)).toEqual([
      'One',
      'Two',
    ]);
    // The second post still went into the group the first run made.
    const [groupId] = [...h.made.groups.keys()];
    expect(h.calls.post.mock.calls[1][3]).toMatchObject({ groupId });
  });

  it('makes no copies when a crash lost the word about finished rows', async () => {
    const h = setup();
    await h.run({ saves: false });
    expect(await h.run()).toEqual({ status: 'SUCCEEDED' });
    expect([
      h.made.groups.size,
      h.made.hypotheses.size,
      h.made.posts.size,
    ]).toEqual([1, 1, 2]);
    expect(h.calls.schedule).toHaveBeenCalledTimes(1);
  });

  it('remembers a lost mark when a person repeats the job', async () => {
    const h = setup();
    // The post is deleted, but the process dies before the row is marked.
    await h.run({ saves: false });
    const refused = () => Promise.reject(new ForbiddenException());
    expect((await h.run({ authorize: refused })).status).toBe('FAILED');
    h.row.attemptCount = 0;
    expect(await h.run()).toEqual({ status: 'SUCCEEDED' });
  });

  it('may be repeated and stopped by whoever may do what the file does', async () => {
    const register = jest.fn();
    let rights: string[] = [];
    const can = jest.fn((_user: string, right: string) =>
      Promise.resolve(rights.includes(right)),
    );
    const findFirst = jest.fn();
    new TelegramUnifiedImportJob(
      { workspaceJob: { findFirst } } as never,
      { register } as never,
      {
        registerRequestByContextId: jest.fn(),
        resolve: () => Promise.resolve({ can }),
      } as never,
    ).onModuleInit();
    const { authorize } = register.mock.calls[0][0];
    const target = { id: 'j1', workspaceId: 'w1' };
    const may = (list: string[], action: string) => {
      rights = list;
      return authorize('u2', target, action);
    };
    findFirst.mockResolvedValue({ payload: { manifest: manifest() } });
    const some = ['posts.view', 'posts.create'];
    expect(await may(some, 'view')).toBe(true);
    // Reading the progress does not read the file.
    expect(findFirst).not.toHaveBeenCalled();
    expect(await may(some, 'manage')).toBe(false);
    expect(
      await may([...some, 'posts.schedule', 'posts.deleteAny'], 'manage'),
    ).toBe(true);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'j1', workspaceId: 'w1' } }),
    );

    findFirst.mockResolvedValue({
      payload: { manifest: { version: 1, delete: { posts: [{ id: 'a' }] } } },
    });
    expect(await may(['posts.deleteAny'], 'manage')).toBe(true);
  });

  it('retries only what failed, with the rows that hang on it', async () => {
    const h = setup();
    h.calls.post.mockImplementationOnce(() =>
      Promise.reject(new Error('storage is down')),
    );
    const first = await h.run();
    expect(first.status).toBe('PARTIAL');
    expect(first.failures?.map((f) => [f.stepKey, f.error.code])).toEqual([
      ['posts:p1', 'TELEGRAM_POST_IMPORT_ROW_FAILED'],
      ['schedule:0', 'TELEGRAM_POST_IMPORT_DEPENDENCY_FAILED'],
    ]);
    h.row.attemptCount = 0;
    expect(await h.run()).toEqual({ status: 'SUCCEEDED' });
    expect(h.calls.post.mock.calls.map(([, , dto]) => dto.title)).toEqual([
      'One',
      'Two',
      'One',
    ]);
    expect(h.calls.remove).toHaveBeenCalledTimes(1);
  });

  it('makes no post whose hypothesis was not created', async () => {
    const h = setup();
    h.calls.hypothesis.mockImplementationOnce(() =>
      Promise.reject(new Error('refused')),
    );
    await h.run();
    expect(h.calls.post.mock.calls.map(([, , dto]) => dto.title)).toEqual([
      'Two',
    ]);
  });

  it('touches nothing when the author lost a right the file needs', async () => {
    const h = setup();
    const result = await h.run({
      authorize: (permission) =>
        permission === 'posts.schedule'
          ? Promise.reject(new ForbiddenException({ code: 'NO_RIGHT' }))
          : Promise.resolve(),
    });
    expect(result).toEqual({ status: 'FAILED', errorCode: 'NO_RIGHT' });
    expect(h.calls.group).not.toHaveBeenCalled();
  });
});

describe('TelegramUnifiedImportAdmissionService', () => {
  const make = (replay: unknown = null) => {
    const jobs = {
      findReplay: jest.fn().mockResolvedValue(replay),
      admit: jest.fn().mockResolvedValue({ job: { id: 'j1' } }),
    };
    const findFirst = jest.fn().mockResolvedValue(null);
    const imports = {
      prepare: jest.fn().mockResolvedValue({ manifest: manifest() }),
    };
    const service = new TelegramUnifiedImportAdmissionService(
      {
        telegramChannel: {
          findFirstOrThrow: () => Promise.resolve({ title: 'Channel' }),
        },
        workspaceJob: { findFirst },
      } as never,
      { resolveWorkspaceIdForUser: () => Promise.resolve('w1') } as never,
      imports as never,
      jobs as never,
    );
    return { service, jobs, imports, findFirst };
  };

  it('counts every row and names the nearest publication', async () => {
    const { service, jobs } = make();
    await service.admit('u1', 'c1', manifest(), 'hash', 'key-12345');
    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'posts.unified_import',
        subject: { type: 'TELEGRAM_CHANNEL', id: 'c1', title: 'Channel' },
        total: 6,
        deadlineAt: new Date(SOON),
        payload: { manifest: manifest() },
      }),
    );
  });

  it('answers a repeat with the first job before the preview checks', async () => {
    const replay = { job: { id: 'j1' } };
    const { service, jobs, imports } = make(replay);
    expect(
      await service.admit('u1', 'c1', manifest(), 'hash', 'key-12345'),
    ).toBe(replay);
    expect(imports.prepare).not.toHaveBeenCalled();
    expect(jobs.admit).not.toHaveBeenCalled();
  });

  it('returns the marked file only of this channel and workspace', async () => {
    const { service, findFirst } = make();
    await expect(service.outcome('u1', 'c1', 'j1')).rejects.toThrow(
      NotFoundException,
    );
    findFirst.mockResolvedValue({ result: { manifest: manifest() } });
    expect(await service.outcome('u1', 'c1', 'j1')).toEqual({
      manifest: manifest(),
    });
    expect(findFirst).toHaveBeenLastCalledWith({
      where: {
        id: 'j1',
        workspaceId: 'w1',
        kind: 'posts.unified_import',
        subjectId: 'c1',
        finishedAt: { not: null },
      },
      select: { result: true },
    });
  });
});
