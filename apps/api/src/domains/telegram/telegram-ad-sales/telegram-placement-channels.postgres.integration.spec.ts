import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  listPlacementChannels,
  removePlacementAccess,
  savePlacementChannels,
} from '@api/telegram/shared/imports/telegram-placement-channels';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { TelegramSystemBotChannelAccessService } from '../telegram-system-bot/telegram-system-bot-channel-access.service';
import { syncTelegramUserAccountDialogs } from '../telegram-user-accounts/telegram-user-account-dialog-sync';

const url = process.env.ADVERTISER_LINKS_TEST_DATABASE_URL;

(url ? describe : describe.skip)('placement channels in PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  const workspaces: string[] = [];

  beforeAll(() => {
    const target = new URL(url!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      !/^\/(e2e_[a-z0-9_]+|telegram_system_qa_ci)$/.test(target.pathname)
    )
      throw new Error('A disposable localhost test database is required');
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
  });
  const workspace = async () => {
    const { id } = await db.workspace.create({
      data: { name: `placement-${randomUUID()}` },
    });
    workspaces.push(id);
    return id;
  };
  beforeEach(async () => {
    workspaceId = await workspace();
  });
  afterAll(async () => {
    await db.workspace.deleteMany({ where: { id: { in: workspaces } } });
    await db.$disconnect();
  });

  const account = () =>
    db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        label: 'Account',
        apiId: '1',
        apiHashEncrypted: 'x',
        apiHashIv: 'x',
        apiHashAuthTag: 'x',
        status: 'connected',
        sessionEncrypted: 'x',
        sessionIv: 'x',
        sessionAuthTag: 'x',
      },
    });
  const scanned = (
    id: string,
    inviteUsers = true,
    title = `Channel ${id}`,
  ) => ({
    id: `-100${id}`,
    title,
    username: null,
    photoUrl: null,
    isCreator: false,
    adminRights: { inviteUsers },
  });
  const scan = (
    accountId: string,
    channels: ReturnType<typeof scanned>[],
    options: { complete?: boolean; only?: string[]; fail?: boolean } = {},
  ) =>
    syncTelegramUserAccountDialogs(
      {
        prisma: db as never,
        encryptionService: { decrypt: () => 'x' } as never,
        sourceAccessService: new TelegramSourceAccessService(db as never),
        mtprotoClient: {
          getAdminChannelsWithProfile: () =>
            options.fail
              ? Promise.reject(new Error('unavailable'))
              : Promise.resolve({
                  channels,
                  profile: null,
                  complete: options.complete ?? true,
                }),
        } as never,
      },
      workspaceId,
      accountId,
      undefined,
      options.only,
    );
  const listed = async (id = workspaceId) =>
    (await listPlacementChannels(db, id)).map((row) => [
      row.telegramChatId,
      ...row.accesses.map(
        (access) => `${access.sourceType}:${access.canManageInviteLinks}`,
      ),
    ]);
  const own = (telegramChatId: string) =>
    db.telegramChannel.create({
      data: { workspaceId, title: 'Ours', telegramChatId },
    });

  it("remembers rights in other channels without adding them to the workspace's own", async () => {
    const { id } = await account();
    const ours = await own('-100501');
    await scan(id, [scanned('501'), scanned('502'), scanned('503', false)]);
    expect(await listed()).toEqual([
      ['502', 'MTPROTO:true'],
      ['503', 'MTPROTO:false'],
    ]);
    expect(
      await db.telegramChannel.findMany({
        where: { workspaceId },
        select: { id: true },
      }),
    ).toEqual([{ id: ours.id }]);
    // A check of one of our channels sees the others too, and must not mix them.
    await own('-100504');
    await scan(id, [scanned('501'), scanned('502'), scanned('504')], {
      only: [ours.id],
    });
    expect(await listed()).toEqual([['502', 'MTPROTO:true']]);
  });

  it('takes rights away only after a complete read', async () => {
    const { id } = await account();
    await scan(id, [scanned('510'), scanned('511')]);
    await scan(id, [scanned('510', false, 'Renamed')], { complete: false });
    expect(await listed()).toEqual([
      ['511', 'MTPROTO:true'],
      ['510', 'MTPROTO:false'],
    ]);
    await expect(scan(id, [], { fail: true })).rejects.toThrow('unavailable');
    expect(await listed()).toHaveLength(2);
    await scan(id, [scanned('510')]);
    expect(await listed()).toEqual([['510', 'MTPROTO:true']]);
    expect(
      await db.telegramPlacementChannel.count({ where: { workspaceId } }),
    ).toBe(1);
  });

  const save = (sourceId: string, checkedAt: Date, ids: string[]) =>
    savePlacementChannels(db, {
      workspaceId,
      sourceId,
      sourceType: 'MTPROTO',
      complete: true,
      checkedAt,
      channels: ids.map((id) => ({
        id,
        title: `${id} at ${checkedAt.getTime()}`,
        canManageInviteLinks: true,
      })),
    });

  it('does not let an older read override a newer one', async () => {
    const { id } = await account();
    await save(id, new Date(1000), ['520', '521']);
    await save(id, new Date(3000), ['520']);
    // It neither takes away, nor gives back, nor renames.
    await save(id, new Date(2000), ['521']);
    expect(await listPlacementChannels(db, workspaceId)).toMatchObject([
      { telegramChatId: '520', title: '520 at 3000' },
    ]);
  });

  it('does not lose the right one source gets while another one leaves', async () => {
    const [leaving, coming] = [await account(), await account()];
    await save(leaving.id, new Date(), ['525']);
    let removal: Promise<void> | undefined;
    // The last right goes away after the write has found the channel and before
    // it adds its own right there.
    const interrupted = db.$extends({
      query: {
        telegramPlacementChannelAccess: {
          async createMany({ args, query }) {
            removal = removePlacementAccess(db, {
              workspaceId,
              sourceId: leaving.id,
              sourceType: 'MTPROTO',
            });
            await Promise.race([
              removal,
              new Promise((resolve) => setTimeout(resolve, 400)),
            ]);
            return query(args);
          },
        },
      },
    }) as unknown as PrismaClient;
    await savePlacementChannels(interrupted, {
      workspaceId,
      sourceId: coming.id,
      sourceType: 'MTPROTO',
      complete: true,
      checkedAt: new Date(),
      channels: [{ id: '525', title: 'Shared', canManageInviteLinks: true }],
    });
    await removal;
    expect(await listed()).toEqual([['525', 'MTPROTO:true']]);
  });

  /** Somebody else's write that does not end. */
  const whileBusy = async (work: () => Promise<void>) => {
    let release: () => void = () => undefined;
    let taken: () => void = () => undefined;
    const isTaken = new Promise<void>((resolve) => (taken = resolve));
    const holder = db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`placement:${workspaceId}`}, 0))`;
        taken();
        await new Promise<void>((resolve) => (release = resolve));
      },
      { timeout: 20_000 },
    );
    await isTaken;
    try {
      await work();
    } finally {
      release();
      await holder;
    }
  };

  it("does not keep the account's own sync waiting, and catches up at the next read", async () => {
    const { id } = await account();
    await whileBusy(async () => {
      const started = Date.now();
      await expect(scan(id, [scanned('526')])).resolves.toMatchObject({
        success: true,
      });
      expect(Date.now() - started).toBeLessThan(2_500);
    });
    expect(await listed()).toEqual([]);
    await scan(id, [scanned('526')]);
    expect(await listed()).toEqual([['526', 'MTPROTO:true']]);
  });

  it('does not fail an update of the bot when placement rights cannot be written', async () => {
    const { id } = await account();
    await scan(id, [scanned('527')]);
    // The same chat is one of our own channels in another workspace.
    const other = await workspace();
    const ours = await db.telegramChannel.create({
      data: { workspaceId: other, title: 'Ours', telegramChatId: '-100527' },
    });
    const write = jest.spyOn(
      TelegramSourceAccessService.prototype,
      'upsertAccess',
    );
    try {
      await whileBusy(async () => {
        await expect(
          botRights('527', 'stranger', 'administrator'),
        ).resolves.toBeUndefined();
      });
      expect(write).toHaveBeenCalledTimes(1);
    } finally {
      write.mockRestore();
    }
    expect(
      await db.telegramChannelSourceAccess.findMany({
        where: { channelId: ours.id },
        select: { role: true, canManageInviteLinks: true },
      }),
    ).toEqual([{ role: 'ADMIN', canManageInviteLinks: true }]);
    // The bot's right here waits for the next event.
    expect(await listed()).toEqual([['527', 'MTPROTO:true']]);
  });

  it('clears what a removed account left at the next read of another one', async () => {
    const [gone, other] = [await account(), await account()];
    await scan(gone.id, [scanned('528')]);
    await db.telegramUserAccountIntegration.delete({ where: { id: gone.id } });
    await scan(other.id, [scanned('529')]);
    expect(await listed()).toEqual([['529', 'MTPROTO:true']]);
  });

  it('does not lose closed channels because of an own one with an empty name', async () => {
    const { id } = await account();
    await db.telegramChannel.create({
      data: { workspaceId, title: 'Ours', username: '@' },
    });
    await scan(id, [scanned('707')]);
    expect(await listed()).toEqual([['707', 'MTPROTO:true']]);
  });

  it('leaves a channel out the moment it becomes ours, and drops it at the next read', async () => {
    const { id } = await account();
    await scan(id, [scanned('530')]);
    await own('530');
    expect(await listed()).toEqual([]);
    await scan(id, [scanned('530')]);
    expect(
      await db.telegramPlacementChannel.count({ where: { workspaceId } }),
    ).toBe(0);
  });

  it('keeps the channel while another source of ours has rights there', async () => {
    const [first, second] = [await account(), await account()];
    await scan(first.id, [scanned('540')]);
    await scan(second.id, [scanned('540')]);
    await removePlacementAccess(db, {
      workspaceId,
      sourceId: first.id,
      sourceType: 'MTPROTO',
    });
    expect(await listed()).toEqual([['540', 'MTPROTO:true']]);
    await scan(second.id, []);
    expect(await listed()).toEqual([]);
  });

  const bot = () =>
    new TelegramSystemBotChannelAccessService(
      db as never,
      { getMe: () => Promise.resolve({ id: 7 }) } as never,
      { token: 'x', environment: 'LOCAL' } as never,
      new TelegramSourceAccessService(db as never),
      { invalidate: () => undefined } as never,
    );
  const botRights = (chat: string, from: string, status: string) =>
    bot().handleMyChatMember({
      from: { id: from },
      chat: { id: `-100${chat}`, type: 'channel', title: 'Client' },
      new_chat_member: { status, user: { id: 7 }, can_invite_users: true },
    });
  const person = async () => {
    const telegramUserId = randomUUID();
    const user = await db.user.create({
      data: {
        email: `${telegramUserId}@example.com`,
        name: 'Person',
        passwordHash: 'x',
        memberships: { create: { workspaceId } },
        telegramSystemBotConnection: {
          create: {
            telegramUserId,
            telegramChatId: telegramUserId,
            currentWorkspaceId: workspaceId,
          },
        },
      },
    });
    return { telegramUserId, userId: user.id };
  };

  it("remembers the bot's rights for the person who gave them, until they are taken", async () => {
    const { telegramUserId, userId } = await person();
    try {
      await botRights('550', telegramUserId, 'administrator');
      expect(await listed()).toEqual([['550', 'BOT:true']]);
      // Anyone in the channel may take them away.
      await botRights('550', 'stranger', 'left');
      expect(await listed()).toEqual([]);
      // Somebody unknown makes the channel nobody's.
      await botRights('551', 'stranger', 'administrator');
      expect(
        await db.telegramPlacementChannel.count({
          where: { telegramChatId: '551' },
        }),
      ).toBe(0);
      await db.workspaceMember.deleteMany({ where: { userId } });
      await botRights('552', telegramUserId, 'administrator');
      expect(await listed()).toEqual([]);
    } finally {
      await db.user.delete({ where: { id: userId } });
    }
  });

  it("adds the bot's rights where an account of ours is already an administrator", async () => {
    const { id } = await account();
    await scan(id, [scanned('560')]);
    await botRights('560', 'stranger', 'administrator');
    const [[, ...rights]] = await listed();
    expect(rights.sort()).toEqual(['BOT:true', 'MTPROTO:true']);
    // The account's own complete read says nothing about the bot.
    await scan(id, []);
    expect(await listed()).toEqual([['560', 'BOT:true']]);
  });

  it('goes away with its workspace and stays invisible to another one', async () => {
    const { id } = await account();
    await scan(id, [scanned('570')]);
    expect(await listed(await workspace())).toEqual([]);
    await db.workspace.delete({ where: { id: workspaceId } });
    expect(
      await db.telegramPlacementChannel.count({ where: { workspaceId } }),
    ).toBe(0);
    expect(
      await db.telegramPlacementChannelAccess.count({ where: { workspaceId } }),
    ).toBe(0);
  });
});
