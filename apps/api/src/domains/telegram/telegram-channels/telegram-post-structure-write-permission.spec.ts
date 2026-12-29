import { ForbiddenException } from '@nestjs/common';
import { WORKSPACE_ROLE_PRESETS } from '@telegram-system/shared';
import { TelegramChannelPostGroupsController } from './telegram-channel-post-groups.controller';
import { TelegramPostCalendarPlannerController } from './telegram-post-calendar-planner.controller';
import { unifiedImportPermissions } from './telegram-unified-import-permissions';
import { TelegramUnifiedImportController } from './telegram-unified-import.controller';

/** Post groups, planner formats and slots, and the unified import need posts.* rights. */
const GROUPS = [
  ['createPostGroup', [{}], 'posts.create'],
  ['importPostGroupsStream', [{}, {}], 'posts.create', 'importPostGroups'],
  ['updatePostGroup', ['g1', {}], 'posts.editAny'],
  ['deletePostGroup', ['g1'], 'posts.deleteAny'],
  ['addPostsToGroup', ['g1', {}], 'posts.editAny'],
  ['removePostFromGroup', ['g1', 'p1'], 'posts.editAny'],
  ['reorderPostGroup', ['g1', {}], 'posts.editAny'],
  ['movePostGroup', ['g1', {}], 'posts.editAny'],
  ['movePostGroupStream', ['g1', {}, {}], 'posts.editAny', 'movePostGroup'],
  ['resetPostGroupToDrafts', ['g1'], 'posts.editAny'],
  [
    'resetPostGroupToDraftsStream',
    ['g1', {}],
    'posts.editAny',
    'resetPostGroupToDrafts',
  ],
] as const;
const PLANNER = [
  ['createFormat', ['c1', {}], 'posts.schedule'],
  ['updateFormat', ['c1', 'f1', {}], 'posts.schedule'],
  ['deleteFormat', ['c1', 'f1'], 'posts.schedule'],
  ['createSlot', ['c1', {}], 'posts.schedule'],
  ['updateSlot', ['c1', 's1', {}], 'posts.schedule'],
  ['deleteSlot', ['c1', 's1'], 'posts.schedule'],
  ['mutateSlotsBatch', ['c1', {}, {}], 'posts.schedule'],
] as const;
const IMPORT = [
  [
    'apply',
    [
      'c1',
      'hash',
      'key-1',
      { version: 1, posts: [{ ref: 'a', action: 'CREATE' }] },
    ],
    'posts.create',
    'admit',
  ],
] as const;
type ControllerType = new (
  ...args: unknown[]
) => Record<string, (...args: unknown[]) => Promise<unknown>>;
type Route = readonly [string, readonly unknown[], string, string?];
const ROUTES: Array<[string, Route, ControllerType]> = [
  ...GROUPS.map((r) => [r[0], r, TelegramChannelPostGroupsController] as const),
  ...PLANNER.map(
    (r) => [r[0], r, TelegramPostCalendarPlannerController] as const,
  ),
  ...IMPORT.map((r) => [r[0], r, TelegramUnifiedImportController] as const),
].map(([name, route, type]) => [
  name,
  route,
  type as unknown as ControllerType,
]);

function call(
  [method, args, , target = method]: Route,
  type: ControllerType,
  keys: readonly string[],
) {
  const write = jest.fn().mockResolvedValue({});
  const authorization = {
    require: jest.fn((_userId: string, key: string) =>
      keys.includes(key)
        ? Promise.resolve()
        : Promise.reject(new ForbiddenException(key)),
    ),
  };
  const stream = {
    stream: (_res: unknown, o: { action: (p: unknown) => unknown }) =>
      Promise.resolve(o.action(jest.fn())),
  };
  const service = { [target]: write };
  const controller =
    (type as unknown) === TelegramUnifiedImportController
      ? new type({}, authorization, service)
      : new type(service, stream, authorization);
  return { write, result: controller[method]({ sub: 'u1' }, ...args) };
}
const preset = (name: string) =>
  WORKSPACE_ROLE_PRESETS.find(({ id }) => id === name)!.permissionKeys;

describe('post structure write permissions', () => {
  it.each(ROUTES)(
    '%s refuses an investor and a seller',
    async (_name, route, type) => {
      for (const role of ['investor', 'seller']) {
        const { write, result } = call(route, type, preset(role));
        await expect(result).rejects.toBeInstanceOf(ForbiddenException);
        expect(write).not.toHaveBeenCalled();
      }
    },
  );

  it.each(ROUTES)('%s needs exactly its key', async (_name, route, type) => {
    const { write, result } = call(route, type, [route[2]]);
    await result;
    expect(write).toHaveBeenCalledTimes(1);
  });

  it.each(ROUTES)('%s works for a content manager', async (_n, route, type) => {
    const { write, result } = call(route, type, preset('contentManager'));
    await result;
    expect(write).toHaveBeenCalledTimes(1);
  });
});

describe('posts named in a new group', () => {
  const group = { postIds: ['p1'] };
  it.each([
    ['createPostGroup', [group], undefined],
    [
      'importPostGroupsStream',
      [{ groups: [{}, group] }, {}],
      'importPostGroups',
    ],
  ] as const)(
    '%s also needs the right to edit posts',
    async (name, args, target) => {
      const route: Route = [name, args, 'posts.create', target];
      const type =
        TelegramChannelPostGroupsController as unknown as ControllerType;
      const refused = call(route, type, ['posts.create']);
      await expect(refused.result).rejects.toThrow('posts.editAny');
      expect(refused.write).not.toHaveBeenCalled();
      const allowed = call(route, type, ['posts.create', 'posts.editAny']);
      await allowed.result;
      expect(allowed.write).toHaveBeenCalledTimes(1);
    },
  );
});

describe('unifiedImportPermissions', () => {
  it('asks for the right of every kind of row in the manifest', () => {
    const row = { ref: 'a' };
    expect(
      unifiedImportPermissions({
        version: 1,
        groups: [{ ...row, action: 'CREATE' }],
        hypotheses: [{ ...row, action: 'ARCHIVE' }],
        posts: [{ ...row, action: 'DELETE' }],
        schedule: [{ action: 'SCHEDULE', postId: 'p1' }],
      }).sort(),
    ).toEqual([
      'posts.create',
      'posts.deleteAny',
      'posts.editAny',
      'posts.schedule',
    ]);
    expect(
      unifiedImportPermissions({
        version: 1,
        delete: { posts: [{ id: 'p' }] },
      }),
    ).toEqual(['posts.deleteAny']);
    expect(
      unifiedImportPermissions({
        version: 1,
        schedule: [{ action: 'UNSCHEDULE', postId: 'p1' }],
      }),
    ).toEqual(['posts.editAny']);
    expect(unifiedImportPermissions({ version: 1 })).toEqual(['posts.editAny']);
  });
});
