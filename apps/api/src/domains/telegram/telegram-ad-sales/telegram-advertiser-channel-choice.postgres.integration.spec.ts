import { randomUUID } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { validateSync } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { CLIENT_CHANNEL_TAKEN } from '@telegram-system/shared';
import { savePlacementChannels } from '@api/telegram/shared/imports/telegram-placement-channels';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramAdvertiserChannelChoiceService } from './telegram-advertiser-channel-choice.service';
import { TelegramAdvertiserChannelsController } from './telegram-advertiser-channels.controller';
import { TelegramAdvertiserChannelsService } from './telegram-advertiser-channels.service';
import { ChooseTelegramAdvertiserChannelDto } from './telegram-advertiser-links.dto';

const url = process.env.ADVERTISER_LINKS_TEST_DATABASE_URL;

describe('choosing a channel: the request', () => {
  it.each([
    [{ placementChannelId: 'channel' }, 0],
    [{ placementChannelId: null }, 0],
    [{}, 1],
    [{ placementChannelId: 7 }, 1],
  ])('%j has %i mistakes', (body, mistakes) => {
    const dto = plainToInstance(ChooseTelegramAdvertiserChannelDto, body);
    expect(validateSync(dto)).toHaveLength(mistakes);
  });
});

(url ? describe : describe.skip)('choosing a channel in PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let me: string;
  let channels: TelegramAdvertiserChannelsService;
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
      data: { name: `choice-${randomUUID()}` },
    });
    workspaces.push(id);
    return id;
  };
  beforeEach(async () => {
    workspaceId = await workspace();
    const user = await db.user.create({
      data: {
        email: `${randomUUID()}@example.test`,
        name: 'Member',
        passwordHash: 'x',
      },
    });
    me = (
      await db.workspaceMember.create({
        data: { workspaceId, userId: user.id },
      })
    ).id;
    channels = new TelegramAdvertiserChannelsService(
      db as never,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
      } as never,
      { read: () => Promise.resolve(null) } as never,
    );
  });
  afterAll(async () => {
    const members = await db.workspaceMember.findMany({
      where: { workspaceId: { in: workspaces } },
      select: { userId: true },
    });
    await db.workspace.deleteMany({ where: { id: { in: workspaces } } });
    await db.user.deleteMany({
      where: { id: { in: members.map((member) => member.userId) } },
    });
    await db.$disconnect();
  });

  /** The real rules of access over the given permissions. */
  const as = (...permissionKeys: string[]) => {
    const access = {
      workspaceId,
      memberId: me,
      isOwner: false,
      permissionKeys,
    };
    const authorization = Object.assign(
      Object.create(WorkspaceAuthorizationService.prototype) as object,
      { context: () => Promise.resolve(access) },
    ) as unknown as WorkspaceAuthorizationService;
    return new TelegramAdvertiserChannelChoiceService(
      db as never,
      authorization,
      channels,
    );
  };
  const all = () => as('mtproto.manageAny');
  const account = async (assignedMemberId: string | null = null) =>
    (
      await db.telegramUserAccountIntegration.create({
        data: {
          workspaceId,
          assignedMemberId,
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
      })
    ).id;
  const seen = (
    sourceId: string,
    chat: string,
    sourceType: 'MTPROTO' | 'BOT' = 'MTPROTO',
    canManageInviteLinks = true,
  ) =>
    savePlacementChannels(db, {
      workspaceId,
      sourceId,
      sourceType,
      complete: false,
      checkedAt: new Date(),
      channels: [
        {
          id: chat,
          title: `Channel ${chat}`,
          username: null,
          canManageInviteLinks,
        },
      ],
    });
  const client = async () =>
    (
      await db.telegramAdvertiser.create({
        data: { workspaceId, displayName: `client-${randomUUID()}` },
      })
    ).id;
  const add = (advertiserId: string, link: string) =>
    channels.create('user', advertiserId, { title: 'Closed', url: link });
  const titles = async (choice: TelegramAdvertiserChannelChoiceService) =>
    (await choice.options('user')).map((option) => option.title);
  const idOf = async (chat: string) =>
    (
      await db.telegramPlacementChannel.findFirstOrThrow({
        where: { workspaceId, telegramChatId: chat },
      })
    ).id;

  it("shows all channels to who manages every account, and only their accounts' to others", async () => {
    await seen(await account(me), '101');
    await seen(await account(), '102');
    await seen('system', '103', 'BOT', false);
    expect(await titles(all())).toEqual([
      'Channel 101',
      'Channel 102',
      'Channel 103',
    ]);
    expect(await titles(as('mtproto.manageOwn'))).toEqual(['Channel 101']);
    await expect(titles(as('adSales.crm.editAny'))).rejects.toThrow(
      ForbiddenException,
    );
    const options = await all().options('user');
    expect(options.map((option) => option.canManageInviteLinks)).toEqual([
      true,
      true,
      false,
    ]);
  });

  const options = async (choice: TelegramAdvertiserChannelChoiceService) =>
    (await choice.options('user')).map((option) => [
      option.title,
      option.canManageInviteLinks,
    ]);

  it.each([
    ['switched off', { isActive: false }],
    ['not connected', { status: 'error' as const }],
    ['signed out', { sessionEncrypted: null }],
  ])(
    'an account that is %s opens no list and gives no links',
    async (_, data) => {
      const mine = await account(me);
      await seen(mine, '701');
      const own = as('mtproto.manageOwn');
      expect(await options(own)).toEqual([['Channel 701', true]]);
      await db.telegramUserAccountIntegration.update({
        where: { id: mine },
        data,
      });
      expect(await options(own)).toEqual([]);
      const dima = await client();
      const { id } = await add(dima, 't.me/+Closed');
      await expect(
        own.choose('user', dima, id, await idOf('701')),
      ).rejects.toThrow('Placement channel not found');
      // Who manages every account still sees it, without a promise of links.
      expect(await options(all())).toEqual([['Channel 701', false]]);
    },
  );

  it('counts only the rights of the accounts the person manages', async () => {
    await seen(await account(me), '801', 'MTPROTO', false);
    await seen(await account(), '801');
    expect(await options(as('mtproto.manageOwn'))).toEqual([
      ['Channel 801', false],
    ]);
    expect(await options(all())).toEqual([['Channel 801', true]]);
  });

  it('tells the access of the chosen channel and forgets it when taken back', async () => {
    await seen(await account(), '201');
    const dima = await client();
    const { id, chosen, chosenTitle, access } = await add(dima, 't.me/+Closed');
    expect([chosen, access?.state]).toEqual([false, 'unknown']);
    const saved = await all().choose('user', dima, id, await idOf('201'));
    expect([saved.chosen, saved.access?.state]).toEqual([true, 'links']);
    expect(saved.title).toBe('Closed');
    const back = await all().choose('user', dima, id, null);
    expect([back.chosen, back.access?.state]).toEqual([false, 'unknown']);
    expect([chosenTitle, saved.chosenTitle, back.chosenTitle]).toEqual([
      null,
      'Channel 201',
      null,
    ]);
  });

  it('refuses a channel the person does not see, one of another workspace and one already ours', async () => {
    await seen(await account(), '301');
    const dima = await client();
    const { id } = await add(dima, 't.me/+Closed');
    const hidden = await idOf('301');
    await expect(
      as('mtproto.manageOwn').choose('user', dima, id, hidden),
    ).rejects.toThrow('Placement channel not found');
    await expect(
      as('adSales.crm.editAny').choose('user', dima, id, null),
    ).rejects.toThrow(ForbiddenException);
    await db.telegramChannel.create({
      data: { workspaceId, title: 'Ours', telegramChatId: '-100301' },
    });
    await expect(all().choose('user', dima, id, hidden)).rejects.toThrow(
      'Placement channel not found',
    );
    workspaceId = await workspace();
    await expect(all().choose('user', dima, id, hidden)).rejects.toThrow(
      'Placement channel not found',
    );
  });

  it('does not give one channel to two cards of a client, even at the same moment', async () => {
    await seen(await account(), '401');
    const [dima, other] = [await client(), await client()];
    const cards = [await add(dima, 't.me/+A'), await add(dima, 't.me/+B')];
    const place = await idOf('401');
    const results = await Promise.allSettled(
      cards.map((card) => all().choose('user', dima, card.id, place)),
    );
    const refused = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason as Error] : [],
    );
    expect(refused.map((error) => error.message)).toEqual([
      CLIENT_CHANNEL_TAKEN,
    ]);
    // Another client may advertise the same channel.
    const theirs = await add(other, 't.me/+C');
    expect((await all().choose('user', other, theirs.id, place)).chosen).toBe(
      true,
    );
  });

  it('follows the chosen channel when it becomes ours', async () => {
    await seen(await account(), '501');
    const dima = await client();
    const { id } = await add(dima, 't.me/+Closed');
    await all().choose('user', dima, id, await idOf('501'));
    const ours = await db.telegramChannel.create({
      data: { workspaceId, title: 'Ours', telegramChatId: '-100501' },
    });
    const [card] = await channels.list('user', dima);
    expect(card.telegramChannelId).toBe(ours.id);
    expect(card.chosenTitle).toBeNull();
  });

  it('keeps the choice but not the name once nobody of ours is in the channel', async () => {
    const source = await account();
    await seen(source, '551');
    const dima = await client();
    const { id } = await add(dima, 't.me/+Closed');
    await all().choose('user', dima, id, await idOf('551'));
    await db.telegramPlacementChannel.deleteMany({ where: { workspaceId } });
    const [card] = await channels.list('user', dima);
    expect([card.chosen, card.chosenTitle]).toEqual([true, null]);
  });

  it('does not touch a card that is already one of ours', async () => {
    await seen(await account(), '601');
    await db.telegramChannel.create({
      data: {
        workspaceId,
        title: 'Ours',
        telegramChatId: '-100602',
        username: 'ours_public',
      },
    });
    const dima = await client();
    const card = await add(dima, 't.me/ours_public');
    expect(card.chosen).toBe(false);
    await expect(
      all().choose('user', dima, card.id, await idOf('601')),
    ).rejects.toThrow('Channel not found');
  });

  it('asks for the right to edit the client before anything else', async () => {
    const choice = { options: jest.fn(), choose: jest.fn() };
    const controller = new TelegramAdvertiserChannelsController(
      channels,
      choice as never,
      {
        requireEditContact: () => Promise.reject(new ForbiddenException()),
      } as never,
    );
    const user = { sub: 'user' } as never;
    await expect(controller.options(user, 'client')).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      controller.choose(user, 'client', 'card', { placementChannelId: null }),
    ).rejects.toThrow(ForbiddenException);
    expect(choice.options).not.toHaveBeenCalled();
    expect(choice.choose).not.toHaveBeenCalled();
  });
});
