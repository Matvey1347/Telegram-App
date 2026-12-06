import { randomUUID } from 'node:crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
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
import { TelegramPublicChannelImportOperationsService } from './telegram-public-channel-import-operations.service';
import { TelegramPublicChannelImportWorker } from './telegram-public-channel-import-worker.service';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

integration('Channel import identity in isolated PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let peerUserId: string;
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
    const peer = await db.user.create({
      data: {
        name: 'Another workspace member',
        email: `import-identity-${randomUUID()}@example.invalid`,
        passwordHash: 'unusable-test-fixture',
      },
    });
    peerUserId = peer.id;
    await db.workspaceMember.create({
      data: { workspaceId, userId: peerUserId, role: 'admin' },
    });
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
    await db.user.deleteMany({ where: { id: { in: [userId, peerUserId] } } });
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

  function durable(
    client: PrismaClient,
    readEntity: () => Promise<ReturnType<typeof buildResolvedTelegramEntity>>,
  ) {
    const channelImporter = importer(client, readEntity);
    const worker = new TelegramPublicChannelImportWorker(
      client as never,
      {
        registerRequestByContextId: jest.fn(),
        resolve: (target: unknown) => {
          if (target !== TelegramChannelImportService)
            throw new Error('Unexpected public import worker provider');
          return Promise.resolve(channelImporter);
        },
      } as never,
    );
    jest.spyOn(worker, 'wake').mockImplementation(() => undefined);
    const workspace = new WorkspaceService(
      client as never,
      new RequestContextService(),
      {
        headers: { 'x-workspace-id': workspaceId },
      } as never,
    );
    const operations = new TelegramPublicChannelImportOperationsService(
      client as never,
      workspace,
      worker,
    );
    return { worker, operations, channelImporter };
  }

  it('resumes a public batch on another worker after the first channel commit', async () => {
    const first = durable(db, async () =>
      buildResolvedTelegramEntity({
        telegramChatId: '184900004',
        username: 'durable_public_first',
        isCreator: true,
      }),
    );
    const resumed = durable(second, async () =>
      buildResolvedTelegramEntity({
        telegramChatId: '184900005',
        username: 'durable_public_second',
        isCreator: true,
      }),
    );
    const payload = {
      clientCommandId: `${Date.now()}:${randomUUID()}`,
      inputs: ['@durable_public_first', 'https://t.me/durable_public_second'],
    };
    const accepted = await first.operations.admit(userId, payload);
    expect(accepted).toMatchObject({
      status: 'PENDING',
      completed: 0,
      total: 2,
    });
    expect(await first.worker.processNext()).toBe(true);
    expect(
      await resumed.operations.admit(userId, {
        ...payload,
        inputs: ['https://t.me/durable_public_first', '@durable_public_second'],
      }),
    ).toMatchObject({
      id: accepted.id,
      completed: 1,
    });
    expect(await resumed.worker.processNext()).toBe(true);
    expect(await first.worker.processNext()).toBe(false);

    const finished = await resumed.operations.detail(userId, accepted.id);
    expect(finished).toMatchObject({
      status: 'SUCCESS',
      completed: 2,
      total: 2,
      items: [{ status: 'IMPORTED' }, { status: 'IMPORTED' }],
    });
    const channels = await db.telegramChannel.findMany({
      where: { workspaceId },
      orderBy: { telegramChatId: 'asc' },
      select: { id: true },
    });
    expect(
      finished.items.map((row) => row.status === 'IMPORTED' && row.channelId),
    ).toEqual(channels.map((row) => row.id));
    expect(
      await db.telegramChannelSourceAccess.count({ where: { workspaceId } }),
    ).toBe(2);
  });

  it('rejects private invite inputs before resolving any Telegram entity', async () => {
    const read = jest.fn<
      Promise<ReturnType<typeof buildResolvedTelegramEntity>>,
      []
    >();
    const { operations, worker } = durable(db, read);
    await expect(
      operations.admit(userId, {
        clientCommandId: `${Date.now()}:${randomUUID()}`,
        inputs: ['https://t.me/+synthetic_invite'],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(await worker.processNext()).toBe(false);
    expect(read).not.toHaveBeenCalled();
  });

  it('scopes public batch history and cancellation to the requesting member', async () => {
    const read = jest
      .fn<Promise<ReturnType<typeof buildResolvedTelegramEntity>>, []>()
      .mockResolvedValue(
        buildResolvedTelegramEntity({
          telegramChatId: '184900007',
          username: 'durable_public_cancelled',
          isCreator: true,
        }),
      );
    const { operations, worker } = durable(db, read);
    const operation = await operations.admit(userId, {
      clientCommandId: `${Date.now()}:${randomUUID()}`,
      inputs: ['@durable_public_cancelled', '@durable_public_unprocessed'],
    });
    expect(await worker.processNext()).toBe(true);
    expect(await operations.list(peerUserId)).toEqual([]);
    await expect(
      operations.cancel(peerUserId, operation.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(await operations.cancel(userId, operation.id)).toMatchObject({
      status: 'CANCELLED',
      completed: 1,
    });
    expect(await worker.processNext()).toBe(false);
    expect(read).toHaveBeenCalledTimes(1);
    expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(1);
  });

  it('cannot leave a channel or access record when the batch claim expires before checkpoint', async () => {
    const read = async () =>
      buildResolvedTelegramEntity({
        telegramChatId: '184900006',
        username: 'durable_public_fenced',
        isCreator: true,
      });
    const first = durable(db, read);
    const resumed = durable(second, read);
    const operation = await first.operations.admit(userId, {
      clientCommandId: `${Date.now()}:${randomUUID()}`,
      inputs: ['@durable_public_fenced'],
    });
    const importPublic = first.channelImporter.importPublicChannel.bind(
      first.channelImporter,
    );
    jest
      .spyOn(first.channelImporter, 'importPublicChannel')
      .mockImplementationOnce((actor, input, options) =>
        importPublic(actor, input, {
          ...options,
          onImported: async (tx, channelId) => {
            await second.telegramPublicChannelImportOperation.update({
              where: { id: operation.id },
              data: { dueAt: new Date(Date.now() - 60_000) },
            });
            await options.onImported(tx, channelId);
          },
        }),
      );

    await first.worker.processNext();
    expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(0);
    expect(
      await db.telegramChannelSourceAccess.count({ where: { workspaceId } }),
    ).toBe(0);
    expect(await db.postGroup.count({ where: { workspaceId } })).toBe(0);
    expect(await resumed.worker.processNext()).toBe(true);
    expect(await resumed.operations.detail(userId, operation.id)).toMatchObject(
      {
        status: 'SUCCESS',
        completed: 1,
      },
    );
    expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(1);
  });

  it.each(['successful lookup', 'revoked session response'])(
    'fences an old session %s after the same account reconnects',
    async (outcome) => {
      const current = buildResolvedTelegramEntity({
        telegramChatId: '184900008',
        username: 'durable_current_identity',
        isCreator: true,
      });
      const first = durable(db, async () => {
        await second.telegramUserAccountIntegration.update({
          where: { id: sourceId },
          data: {
            telegramUserId: '184910000',
            sessionEncrypted: 'replacement-fixture',
            sessionIv: 'replacement-fixture',
            sessionAuthTag: 'replacement-fixture',
          },
        });
        if (outcome === 'revoked session response')
          throw new Error('AUTH_KEY_UNREGISTERED');
        return { ...current, telegramChatId: '184900009' };
      });
      const resumed = durable(second, async () => current);
      const operation = await first.operations.admit(userId, {
        clientCommandId: `${Date.now()}:${randomUUID()}`,
        inputs: ['@durable_current_identity'],
      });

      expect(await first.worker.processNext()).toBe(true);
      expect(
        await db.telegramUserAccountIntegration.findUnique({
          where: { id: sourceId },
        }),
      ).toMatchObject({
        telegramUserId: '184910000',
        status: 'connected',
        lastErrorMessage: null,
      });
      expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(
        0,
      );
      expect(await first.operations.detail(userId, operation.id)).toMatchObject(
        { completed: 0 },
      );

      await db.telegramPublicChannelImportOperation.updateMany({
        where: { id: operation.id, status: 'PENDING' },
        data: { dueAt: new Date(Date.now() - 1_000) },
      });
      expect(await resumed.worker.processNext()).toBe(true);
      expect(
        await resumed.operations.detail(userId, operation.id),
      ).toMatchObject({ status: 'SUCCESS', completed: 1 });
      expect(
        await db.telegramChannel.findMany({
          where: { workspaceId },
          select: { telegramChatId: true },
        }),
      ).toEqual([{ telegramChatId: '184900008' }]);
    },
  );

  it('defers a second public operation during a persisted same-account FloodWait', async () => {
    const read = jest
      .fn<Promise<ReturnType<typeof buildResolvedTelegramEntity>>, []>()
      .mockRejectedValueOnce(new Error('FLOOD_WAIT_42'))
      .mockResolvedValue(
        buildResolvedTelegramEntity({
          telegramChatId: '184900010',
          username: 'second_public_during_wait',
          isCreator: true,
        }),
      );
    const { operations, worker } = durable(db, read);
    const first = await operations.admit(userId, {
      clientCommandId: `${Date.now()}:${randomUUID()}`,
      inputs: ['@first_public_flood_wait'],
    });
    expect(await worker.processNext()).toBe(true);
    const account = await db.telegramUserAccountIntegration.findUniqueOrThrow({
      where: { id: sourceId },
    });
    expect(account.publicChannelImportRetryAfter?.getTime()).toBeGreaterThan(
      Date.now() + 30_000,
    );

    const resumed = durable(second, read);
    const queued = await resumed.operations.admit(userId, {
      clientCommandId: `${Date.now()}:${randomUUID()}`,
      inputs: ['@second_public_during_wait'],
    });
    expect(await resumed.worker.processNext()).toBe(true);
    expect(read).toHaveBeenCalledTimes(1);
    expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(0);
    expect(await operations.detail(userId, first.id)).toMatchObject({
      completed: 0,
    });
    expect(await operations.detail(userId, queued.id)).toMatchObject({
      completed: 0,
    });
    const [active, deferred] = await Promise.all(
      [first.id, queued.id].map((id) =>
        db.telegramPublicChannelImportOperation.findUniqueOrThrow({
          where: { id },
          select: { attempts: true, dueAt: true },
        }),
      ),
    );
    expect(active.attempts).toBe(1);
    expect(deferred.attempts).toBe(0);
    expect(deferred.dueAt).toEqual(account.publicChannelImportRetryAfter);

    const afterWait = new Date(Date.now() - 1_000);
    await db.telegramUserAccountIntegration.update({
      where: { id: sourceId },
      data: { publicChannelImportRetryAfter: afterWait },
    });
    await db.telegramPublicChannelImportOperation.updateMany({
      where: { id: queued.id },
      data: { dueAt: afterWait },
    });
    expect(await resumed.worker.processNext()).toBe(true);
    expect(await operations.detail(userId, queued.id)).toMatchObject({
      status: 'SUCCESS',
      completed: 1,
    });
    expect(read).toHaveBeenCalledTimes(2);
  });
});
