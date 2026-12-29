import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { WorkspaceJobStop } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramManagedPostGroupBulkService } from './telegram-managed-post-group-bulk.service';
import { TelegramPostsActionAdmissionService } from './telegram-posts-action-admission.service';
import {
  TelegramPostsActionJob,
  type PostsActionKind,
} from './telegram-posts-action-job';

const PUBLISH = 'posts.publish_group';
const RESET = 'posts.reset_group';
const DELETE = 'posts.delete_batch';
const time = (hour: number) => new Date(Date.UTC(2100, 0, 1, hour));
type Row = {
  id: string;
  title: string;
  status: string;
  scheduledAt: Date | null;
  publishedAt: Date | null;
  takenBack: boolean;
};
const row = (id: string, status: string, at?: Date): Row => ({
  id,
  title: `Post ${id}`,
  status,
  scheduledAt: status === 'SCHEDULED' ? (at ?? time(10)) : null,
  publishedAt: status === 'PUBLISHED' ? (at ?? time(1)) : null,
  takenBack: false,
});

/** The rows as they were asked about; `rows` may change afterwards. */
function setup(
  kind: PostsActionKind,
  rows: Row[],
  refused: Record<string, object> = {},
  groups: { id: string; title: string }[] = [],
) {
  const present = groups.map(({ id }) => id);
  const deleteGroup = jest.fn((id: string) => {
    present.splice(present.indexOf(id), 1);
    return Promise.resolve();
  });
  const items = rows.map(({ id, title, status, ...times }) => ({
    postId: id,
    title,
    status,
    scheduledAt: times.scheduledAt?.toISOString() ?? null,
    publishedAt: times.publishedAt?.toISOString() ?? null,
  }));
  const acted: string[] = [];
  const act = jest.fn(
    async (
      ids: string[],
      onProgress: (item: object) => Promise<void>,
      beforePost: (postId: string) => Promise<boolean>,
    ) => {
      // The service goes over all posts of the group, not only the asked ones.
      for (const { id } of [...rows]) {
        if (!(await beforePost(id))) continue;
        expect(ids).toContain(id);
        acted.push(id);
        const refusal = refused[id];
        if (!refusal) {
          const index = rows.findIndex((post) => post.id === id);
          if (kind === DELETE) rows.splice(index, 1);
          else
            rows[index] =
              kind === PUBLISH
                ? row(id, 'PUBLISHED', time(5))
                : row(id, 'DRAFT');
        }
        await onProgress({
          postId: id,
          success: !refusal,
          message: 'Post',
          ...refusal,
        });
      }
    },
  );
  const checkpoint = jest.fn().mockResolvedValue(undefined);
  const progress = jest.fn().mockResolvedValue(undefined);
  const authorize = jest.fn().mockResolvedValue(undefined);
  const none = {} as never;
  const run = () =>
    new TelegramPostsActionJob(none, none, none).run(
      kind,
      {
        job: {
          actorUserId: 'u1',
          subjectId: 'c1',
          payload: {
            askedAt: time(0).toISOString(),
            groupId: 'g1',
            items,
            groups,
          },
        } as never,
        checkpoint,
        progress,
      },
      {
        act,
        authorize,
        deleteGroup,
        groups: () => Promise.resolve([...present]),
        posts: (ids) =>
          Promise.resolve(
            rows
              .filter(({ id }) => ids.includes(id))
              .map((post) => ({
                ...post,
              })),
          ),
      },
    );
  return {
    run,
    act,
    acted,
    deleteGroup,
    checkpoint,
    progress,
    authorize,
    rows,
  };
}
const codes = (result: {
  failures?: { stepKey: string; error: { code: string } }[];
}) =>
  Object.fromEntries(
    (result.failures ?? []).map(({ stepKey, error }) => [stepKey, error.code]),
  );

describe('TelegramPostsActionJob', () => {
  it.each([PUBLISH, RESET, DELETE] as const)(
    '%s takes every post, one step each, and goes on after a restart',
    async (kind) => {
      const h = setup(kind, [
        row('a', 'SCHEDULED'),
        row('b', 'FAILED'),
        row('c', 'SCHEDULED', time(11)),
      ]);
      h.checkpoint
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new WorkspaceJobStop('shutdown'));
      await expect(h.run()).rejects.toBeInstanceOf(WorkspaceJobStop);
      expect(h.acted).toEqual(['a']);

      await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
      expect(h.acted).toEqual(['a', 'b', 'c']);
      expect(h.checkpoint).toHaveBeenCalledTimes(4);
      const counts = h.progress.mock.calls.map(([{ completed }]) => completed);
      // The second run starts from what the first has done.
      expect(counts).toEqual([0, 1, 1, 2, 3, 3]);
    },
  );

  it('publishes a post again when asked to, and only once', async () => {
    const h = setup(PUBLISH, [row('a', 'PUBLISHED', time(1))]);
    await h.run();
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.acted).toEqual(['a']);
  });

  it('does not touch posts a person has changed since', async () => {
    const publish = setup(PUBLISH, [
      row('moved', 'SCHEDULED'),
      row('back', 'SCHEDULED'),
      row('gone', 'DRAFT'),
      row('ours', 'SCHEDULED'),
    ]);
    publish.rows[0].scheduledAt = time(15);
    Object.assign(publish.rows[1], row('back', 'DRAFT'), { takenBack: true });
    // Our own unscheduling before the send keeps no copy of the post.
    Object.assign(publish.rows[3], row('ours', 'DRAFT'));
    publish.rows.splice(2, 1);
    const result = await publish.run();
    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toEqual({
      moved: 'TELEGRAM_POST_CHANGED_MEANWHILE',
      back: 'TELEGRAM_POST_CHANGED_MEANWHILE',
      gone: 'TELEGRAM_MANAGED_POST_NOT_FOUND',
    });
    expect(publish.acted).toEqual(['ours']);
  });

  it.each([RESET, DELETE] as const)(
    '%s leaves a post that went out meanwhile',
    async (kind) => {
      const h = setup(kind, [
        row('out', 'SCHEDULED'),
        row('checked', 'PUBLISHING'),
      ]);
      h.rows[0] = row('out', 'PUBLISHED');
      h.rows[1] = row('checked', 'PUBLISHED');
      expect(codes(await h.run())).toEqual({
        out: 'TELEGRAM_POST_CHANGED_MEANWHILE',
      });
      expect(h.acted).toEqual(['checked']);
    },
  );

  it('reads a post again right before its step', async () => {
    const h = setup(DELETE, [row('a', 'DRAFT'), row('b', 'SCHEDULED')]);
    h.checkpoint.mockImplementation(() => {
      const second = h.rows.find(({ id }) => id === 'b')!;
      second.scheduledAt = time(20);
      return Promise.resolve();
    });
    expect(codes(await h.run())).toEqual({
      b: 'TELEGRAM_POST_CHANGED_MEANWHILE',
    });
    expect(h.acted).toEqual(['a']);
  });

  it('names a failed post and lets a person repeat it', async () => {
    const h = setup(PUBLISH, [row('a', 'DRAFT'), row('b', 'DRAFT')], {
      b: { error: 'No rights', errorCode: 'NO_RIGHTS' },
    });
    await expect(h.run()).resolves.toEqual({
      status: 'PARTIAL',
      failures: [
        {
          stepKey: 'b',
          title: 'Post b',
          channel: null,
          error: { code: 'NO_RIGHTS', message: 'No rights' },
          retryable: true,
        },
      ],
    });
  });

  it('gives the reason of a group that cannot be worked with to every post', async () => {
    const h = setup(RESET, [row('a', 'SCHEDULED')]);
    h.act.mockRejectedValue(
      new NotFoundException({ code: 'TELEGRAM_POST_GROUP_NOT_FOUND' }),
    );
    const result = await h.run();
    expect(result.status).toBe('FAILED');
    expect(codes(result)).toEqual({ a: 'TELEGRAM_POST_GROUP_NOT_FOUND' });
  });

  it('leaves the groups alone when it is stopped after the last post', async () => {
    const h = setup(DELETE, [row('a', 'DRAFT')], {}, [
      { id: 'g1', title: 'Group' },
    ]);
    h.checkpoint
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new WorkspaceJobStop('cancel'));
    await expect(h.run()).rejects.toBeInstanceOf(WorkspaceJobStop);
    expect(h.acted).toEqual(['a']);
    expect(h.deleteGroup).not.toHaveBeenCalled();
  });

  it('deletes the groups after the posts and says which one is refused', async () => {
    const groups = ['g1', 'g2', 'system'].map((id) => ({ id, title: id }));
    const h = setup(DELETE, [row('a', 'DRAFT')], {}, groups);
    h.deleteGroup.mockImplementationOnce(() =>
      Promise.reject(new Error('connection lost')),
    );
    await expect(h.run()).rejects.toThrow('connection lost');
    expect(h.acted).toEqual(['a']);

    h.deleteGroup.mockClear();
    const real = h.deleteGroup.getMockImplementation()!;
    h.deleteGroup.mockImplementation((id) =>
      id === 'system'
        ? Promise.reject(
            new ForbiddenException({ code: 'TELEGRAM_POST_NOT_EDITABLE' }),
          )
        : real(id),
    );
    const result = await h.run();
    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toEqual({
      'group:system': 'TELEGRAM_POST_NOT_EDITABLE',
    });
    expect(h.progress).toHaveBeenLastCalledWith({
      phase: 'DELETING',
      completed: 3,
    });
    await h.run();
    // A repeat takes only the group that is still there.
    expect(h.deleteGroup.mock.calls.map(([id]) => id)).toEqual([
      'g1',
      'g2',
      'system',
      'system',
    ]);
  });

  it('runs again after a lost database and stops without the right', async () => {
    const h = setup(RESET, [row('a', 'SCHEDULED')]);
    h.act.mockRejectedValueOnce(new Error('connection lost'));
    await expect(h.run()).rejects.toThrow('connection lost');
    h.authorize.mockRejectedValueOnce(new ForbiddenException());
    await expect(h.run()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'TELEGRAM_POST_ACTION_FAILED',
    });
    expect(h.acted).toEqual([]);
  });
});

it('a stop while the outcome is saved is not a failed post', async () => {
  const post = {
    ...row('a', 'DRAFT'),
    publishMode: null,
    telegramScheduledMessageIds: [],
  };
  const publish = jest.fn().mockResolvedValue({ status: 'PUBLISHED' });
  const none = {} as never;
  const service = new TelegramManagedPostGroupBulkService(
    {
      postGroup: {
        findFirst: () =>
          Promise.resolve({ telegramChannelId: 'c1', posts: [post] }),
      },
    } as never,
    { workspace: () => Promise.resolve('w1') } as never,
    none,
    { publishManagedPost: publish } as never,
    none,
  );
  const saved = jest.fn().mockRejectedValue(new WorkspaceJobStop('shutdown'));
  await expect(
    service.publishPostGroup('u1', 'g1', {}, saved, () =>
      Promise.resolve(true),
    ),
  ).rejects.toBeInstanceOf(WorkspaceJobStop);
  expect(saved).toHaveBeenCalledTimes(1);
  expect(saved.mock.calls[0][0]).toMatchObject({ success: true });
});

describe('TelegramPostsActionAdmissionService', () => {
  function admission(posts: Row[], batchOwned = 0) {
    const admit = jest.fn().mockResolvedValue('accepted');
    const findReplay = jest.fn().mockResolvedValue(null);
    const findFirst = jest.fn().mockResolvedValue({
      telegramChannel: { id: 'c1', title: 'Channel' },
      posts,
    });
    const service = new TelegramPostsActionAdmissionService(
      {
        postGroup: {
          findFirst,
          findMany: () => Promise.resolve([{ id: 'g1', title: 'Group' }]),
        },
        telegramChannel: {
          findFirst: () => Promise.resolve({ id: 'c1', title: 'Channel' }),
        },
        telegramManagedPost: { findMany: () => Promise.resolve(posts) },
        telegramPostBatchDelivery: { count: () => Promise.resolve(batchOwned) },
      } as never,
      { resolveWorkspaceIdForUser: () => Promise.resolve('w1') } as never,
      { admit, findReplay } as never,
    );
    return { service, admit, findReplay, findFirst };
  }
  const group = () => [
    row('draft', 'DRAFT'),
    row('planned', 'SCHEDULED'),
    row('failed', 'FAILED'),
    row('out', 'PUBLISHED'),
    row('now', 'PUBLISHING'),
  ];
  const taken = (admit: jest.Mock) =>
    admit.mock.calls[0][0].payload.items.map(
      ({ postId }: { postId: string }) => postId,
    );

  it('takes the posts of the group that the person has chosen', async () => {
    const all = admission(group());
    await expect(all.service.publishGroup('u1', 'g1', {}, 'key')).resolves.toBe(
      'accepted',
    );
    expect(taken(all.admit)).toEqual(['draft', 'planned', 'failed', 'now']);
    expect(all.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: PUBLISH,
        idempotencyKey: 'key',
        subject: { type: 'TELEGRAM_CHANNEL', id: 'c1', title: 'Channel' },
        phase: 'PUBLISHING',
        total: 4,
      }),
    );

    const some = admission(group());
    await some.service.publishGroup(
      'u1',
      'g1',
      {
        includeScheduled: false,
        includeFailed: false,
        republishPublished: true,
      },
      undefined,
    );
    expect(taken(some.admit)).toEqual(['draft', 'out', 'now']);

    const reset = admission(group());
    await reset.service.resetGroup('u1', 'g1', undefined);
    expect(taken(reset.admit)).toEqual(['planned', 'failed', 'out', 'now']);
  });

  it('deletes the posts that are still there, each once', async () => {
    const h = admission([row('a', 'SCHEDULED')]);
    await h.service.deletePosts(
      'u1',
      'c1',
      { postIds: ['a', ' a ', 'missing'], groupIds: ['g1'] },
      undefined,
    );
    expect(h.admit.mock.calls[0][0]).toMatchObject({
      kind: DELETE,
      total: 2,
      fingerprint: {
        channelId: 'c1',
        postIds: ['a', 'missing'],
        groupIds: ['g1'],
      },
      payload: {
        groups: [{ id: 'g1', title: 'Group' }],
        groupId: null,
        items: [
          {
            postId: 'a',
            title: 'Post a',
            status: 'SCHEDULED',
            scheduledAt: time(10).toISOString(),
            publishedAt: null,
          },
        ],
      },
    });
  });

  it('refuses what cannot be done and changes nothing', async () => {
    const empty = admission([row('a', 'DRAFT')]);
    await expect(
      empty.service.resetGroup('u1', 'g1', undefined),
    ).rejects.toMatchObject({
      response: { code: 'TELEGRAM_POST_NOTHING_TO_DO' },
    });
    const owned = admission(group(), 1);
    await expect(
      owned.service.publishGroup('u1', 'g1', {}, undefined),
    ).rejects.toMatchObject({
      response: { code: 'TELEGRAM_POST_NOT_EDITABLE' },
    });
    const none = admission([]);
    await expect(
      none.service.deletePosts('u1', 'c1', { postIds: ['a'] }, undefined),
    ).rejects.toMatchObject({
      response: { code: 'TELEGRAM_MANAGED_POST_NOT_FOUND' },
    });
    for (const { admit } of [empty, owned, none])
      expect(admit).not.toHaveBeenCalled();
  });

  it('answers a repeat with the same job without reading the posts', async () => {
    const h = admission(group());
    h.findReplay.mockResolvedValue('same job');
    await expect(h.service.resetGroup('u1', 'g1', 'key')).resolves.toBe(
      'same job',
    );
    expect(h.findFirst).not.toHaveBeenCalled();
  });
});
