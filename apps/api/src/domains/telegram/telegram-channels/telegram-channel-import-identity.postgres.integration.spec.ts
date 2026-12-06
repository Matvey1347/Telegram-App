import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { buildResolvedTelegramEntity } from '../../../test-support/telegram-test-builders';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramChannelImportPolicyService } from './telegram-channel-import-policy.service';
import { TelegramChannelImportPreparationService } from './telegram-channel-import-preparation.service';
import { TelegramChannelImportService } from './telegram-channel-import.service';
import { TelegramChannelSchemaCompatibilityService } from './telegram-channel-schema-compatibility.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { TelegramManagedPostGroupPresentationService } from './telegram-managed-post-group-presentation.service';
import { TelegramPostGroupStore } from './telegram-post-group.store';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

integration('Channel import identity in isolated PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let sourceId: string;

  beforeAll(() => {
    const url = new URL(databaseUrl!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !['postgres:', 'postgresql:'].includes(url.protocol)
    ) {
      throw new Error('Channel import tests require an isolated localhost DB');
    }
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
    second = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });

  beforeEach(async () => {
    const workspace = await db.workspace.create({
      data: { name: 'Isolated import workspace' },
    });
    workspaceId = workspace.id;
    const user = await db.user.create({
      data: {
        name: 'Channel import actor',
        email: `import-identity-${randomUUID()}@example.invalid`,
        passwordHash: 'unusable-test-fixture',
      },
    });
    userId = user.id;
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId, role: 'admin' },
    });
    const source = await db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        assignedMemberId: member.id,
        label: 'Synthetic Telegram connection',
        status: 'connected',
        apiId: '1',
        apiHashEncrypted: 'fixture',
        apiHashIv: 'fixture',
        apiHashAuthTag: 'fixture',
        sessionEncrypted: 'fixture',
        sessionIv: 'fixture',
        sessionAuthTag: 'fixture',
      },
    });
    sourceId = source.id;
  });

  afterEach(async () => {
    await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.user.deleteMany({ where: { id: userId } });
  });

  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  function importer(
    client: PrismaClient,
    readEntity: () => Promise<ReturnType<typeof buildResolvedTelegramEntity>>,
  ) {
    const prisma = client as never;
    const workspace = new WorkspaceService(
      prisma,
      new RequestContextService(),
      {
        headers: { 'x-workspace-id': workspaceId },
      } as never,
    );
    const support = new TelegramChannelsSupportService(
      workspace,
      {} as never,
      {} as never,
    );
    const transport = { getPublicChannelInfo: readEntity } as never;
    const sources = new TelegramSourceAccessService(prisma);
    const access = new TelegramChannelAccessService(
      prisma,
      { decrypt: () => 'synthetic-transport-fixture' } as never,
      transport,
      sources,
      {} as never,
      {} as never,
      {} as never,
      support,
    );
    const catalog = {
      findOne: (_actor: string, id: string) =>
        client.telegramChannel.findFirstOrThrow({ where: { id, workspaceId } }),
    } as never;
    const compatibility = new TelegramChannelSchemaCompatibilityService(prisma);
    const policy = new TelegramChannelImportPolicyService(
      prisma,
      compatibility,
      support,
    );
    const preparation = new TelegramChannelImportPreparationService(
      prisma,
      transport,
      support,
      access,
      catalog,
      {} as never,
      {} as never,
      {} as never,
    );
    const groups = new TelegramPostGroupStore(
      prisma,
      compatibility,
      new TelegramManagedPostGroupPresentationService(prisma),
    );
    return new TelegramChannelImportService(
      prisma,
      transport,
      sources,
      support,
      access,
      policy,
      catalog,
      {} as never,
      {} as never,
      {} as never,
      preparation,
      groups,
    );
  }

  it('keeps an existing different Telegram identity separate when its username is reused', async () => {
    const old = await db.telegramChannel.create({
      data: {
        workspaceId,
        title: 'Earlier identity',
        username: 'reused_public_name',
        telegramChatId: '184900001',
      },
    });
    await db.telegramChannelAdminLink.create({
      data: {
        workspaceId,
        telegramChannelId: old.id,
        telegramUserAccountIntegrationId: sourceId,
      },
    });
    const info = buildResolvedTelegramEntity({
      telegramChatId: '184900002',
      username: 'reused_public_name',
      title: 'Current identity',
      isCreator: false,
      adminRights: null,
    });
    const options = { runInitialSync: false };
    await expect(
      importer(db, async () => info).importChannel(
        userId,
        { input: '@reused_public_name' },
        undefined,
        options,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    const imported = await importer(db, async () => ({
      ...info,
      isCreator: true,
    })).importChannel(
      userId,
      { input: '@reused_public_name' },
      undefined,
      options,
    );
    expect(imported.id).not.toBe(old.id);
    expect(
      await db.telegramChannel.findUnique({ where: { id: old.id } }),
    ).toMatchObject({ telegramChatId: '184900001', title: 'Earlier identity' });
    expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(2);
  });

  it('serializes competing imports for differently formatted forms of the same chat ID', async () => {
    let arrivals = 0;
    let release!: () => void;
    const bothRead = new Promise<void>((resolve) => {
      release = resolve;
    });
    const info = (telegramChatId: string) => async () => {
      if (++arrivals === 2) release();
      await bothRead;
      return buildResolvedTelegramEntity({
        telegramChatId,
        username: 'same_public_channel',
        title: 'Resolved channel',
        isCreator: true,
      });
    };
    const options = { runInitialSync: false };
    const [left, right] = await Promise.all([
      importer(db, info('184900003')).importChannel(
        userId,
        { input: '@same_public_channel' },
        undefined,
        options,
      ),
      importer(second, info('-100184900003')).importChannel(
        userId,
        { input: '@same_public_channel' },
        undefined,
        options,
      ),
    ]);
    expect(left.id).toBe(right.id);
    expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(1);
    expect(
      await db.postGroup.count({
        where: { workspaceId, telegramChannelId: left.id, isSystem: true },
      }),
    ).toBeGreaterThan(0);
  });
});
