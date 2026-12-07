import { randomBytes, randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import { readTelegramImportClock } from './telegram-import-operation-time';
import {
  assertLivePrivateChannelImport,
  checkpointPrivateChannelImport,
  checkPrivateChannelImportClaim,
  claimPrivateChannelImport,
  lockPrivateChannelImportScope,
  nextPrivateChannelImportDue,
  PRIVATE_CHANNEL_IMPORT_EXPIRY_MS,
  PrivateChannelImportAccessRevoked,
  type PrivateChannelImportClaim,
  PrivateChannelImportClaimLost,
  type PrivateChannelImportScope,
  privateChannelImportStatus,
  privateChannelImportStatusSelect,
  prunePrivateChannelImportHistory,
} from './telegram-private-channel-import-store';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

integration('Private Telegram channel import store in PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let scope: PrivateChannelImportScope;
  let foreign: PrivateChannelImportScope;

  beforeAll(() => {
    const url = new URL(databaseUrl!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !['postgres:', 'postgresql:'].includes(url.protocol)
    ) {
      throw new Error(
        'Private channel import tests require a local scratch DB',
      );
    }
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
    second = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
  });

  async function createScope() {
    const workspace = await db.workspace.create({
      data: { name: 'Isolated private channel import workspace' },
    });
    const user = await db.user.create({
      data: {
        name: 'Private channel import actor',
        email: `${randomUUID()}@example.invalid`,
        passwordHash: 'unusable-test-fixture',
      },
    });
    await db.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: user.id },
    });
    return { workspaceId: workspace.id, actorUserId: user.id };
  }

  async function enqueue(
    overrides: Partial<Prisma.TelegramPrivateChannelImportOperationUncheckedCreateInput> = {},
  ) {
    const now = await readTelegramImportClock(db);
    return db.telegramPrivateChannelImportOperation.create({
      data: {
        ...scope,
        clientCommandId: randomUUID(),
        inputDigest: randomBytes(32).toString('hex'),
        inviteEncrypted: randomUUID(),
        inviteIv: randomUUID(),
        inviteAuthTag: randomUUID(),
        dueAt: now,
        expiresAt: new Date(now.getTime() + PRIVATE_CHANNEL_IMPORT_EXPIRY_MS),
        createdAt: now,
        updatedAt: now,
        ...overrides,
      },
    });
  }

  async function requireClaim(client = db): Promise<PrivateChannelImportClaim> {
    const result = await claimPrivateChannelImport(client);
    if (!result || 'expired' in result)
      throw new Error('Expected to claim a synthetic operation');
    return result;
  }

  beforeEach(async () => {
    scope = await createScope();
    foreign = await createScope();
  });

  afterEach(async () => {
    await db.workspace.deleteMany({
      where: { id: { in: [scope.workspaceId, foreign.workspaceId] } },
    });
    await db.user.deleteMany({
      where: { id: { in: [scope.actorUserId, foreign.actorUserId] } },
    });
  });

  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  it('grants one 180-second claim and fences a worker after another recovers its lease', async () => {
    const operation = await enqueue();
    await expect(nextPrivateChannelImportDue(db)).resolves.toMatchObject({
      dueAt: operation.dueAt, dbNow: expect.any(Date),
      });
    const first = await Promise.all([
      claimPrivateChannelImport(db),
      claimPrivateChannelImport(second),
    ]);
    const claims = first.filter(
      (row): row is PrivateChannelImportClaim =>
        row !== null && !('expired' in row),
    );
    expect(claims).toHaveLength(1);
    const [old] = claims;
    await expect(
      checkPrivateChannelImportClaim(second, old),
    ).resolves.toBeUndefined();
    const running =
      await db.telegramPrivateChannelImportOperation.findUniqueOrThrow({
        where: { id: operation.id },
      });
    expect(running.status).toBe('RUNNING');
    expect(running.dueAt!.getTime() - running.updatedAt.getTime()).toBe(
      180_000,
    );
    await expect(nextPrivateChannelImportDue(db)).resolves.toMatchObject({
      dueAt: running.dueAt, dbNow: expect.any(Date),
      });

    await db.telegramPrivateChannelImportOperation.update({
      where: { id: operation.id },
      data: { dueAt: new Date(running.updatedAt.getTime() - 1) },
    });
    const fresh = await requireClaim(second);
    expect(fresh.checkOnly).toBe(operation.checkOnly);
    expect(fresh.claimToken).not.toBe(old.claimToken);
    await expect(
      db.$transaction((tx) =>
        checkpointPrivateChannelImport(tx, old, {
          status: 'FAILED',
          errorCode: 'STALE',
        }),
      ),
    ).rejects.toBeInstanceOf(PrivateChannelImportClaimLost);
  });

  it.each(['AWAITING_APPROVAL', 'CHECK_REQUIRED'] as const)(
    'retains a %s invite until a single expiration clears its ciphertext',
    async (status) => {
      const operation = await enqueue();
      const claim = await requireClaim();
      await db.$transaction((tx) =>
        checkpointPrivateChannelImport(tx, claim, {
          status,
          errorCode: status,
        }),
      );
      await expect(
        db.telegramPrivateChannelImportOperation.findUniqueOrThrow({
          where: { id: operation.id },
        }),
      ).resolves.toMatchObject({
        status,
        checkOnly: true,
        claimToken: null,
        dueAt: operation.expiresAt,
        inviteEncrypted: operation.inviteEncrypted,
      });
      await expect(claimPrivateChannelImport(second)).resolves.toBeNull();
      await expect(nextPrivateChannelImportDue(second)).resolves.toMatchObject({
        dueAt: operation.expiresAt, dbNow: expect.any(Date),
        });

      const now = await readTelegramImportClock(db);
      const expiredAt = new Date(now.getTime() - 1);
      await db.telegramPrivateChannelImportOperation.update({
        where: { id: operation.id },
        data: { expiresAt: expiredAt, dueAt: expiredAt },
      });
      await expect(claimPrivateChannelImport(second)).resolves.toEqual({
        expired: true,
      });
      await expect(claimPrivateChannelImport(db)).resolves.toBeNull();
      await expect(nextPrivateChannelImportDue(db)).resolves.toBeNull();
      await expect(
        db.telegramPrivateChannelImportOperation.findUniqueOrThrow({
          where: { id: operation.id },
        }),
      ).resolves.toMatchObject({
        status: 'FAILED',
        errorCode: 'EXPIRED',
        claimToken: null,
        dueAt: null,
        inviteEncrypted: null,
        inviteIv: null,
        inviteAuthTag: null,
      });
    },
  );

  it('caps the lease at the absolute deadline and removes ciphertext on success', async () => {
    // The test simulates an operation already near its original acceptance deadline.
    const now = await readTelegramImportClock(db);
    const operation = await enqueue({
      expiresAt: new Date(now.getTime() + 40_000),
    });
    expect(privateChannelImportStatus(operation).canCancel).toBe(true);
    const claim = await requireClaim();
    await expect(nextPrivateChannelImportDue(db)).resolves.toMatchObject({
      dueAt: operation.expiresAt, dbNow: expect.any(Date),
      });
    const channelId = randomUUID();
    await db.$transaction((tx) =>
      checkpointPrivateChannelImport(tx, claim, {
        status: 'SUCCESS',
        channelId,
      }),
    );
    const completed =
      await db.telegramPrivateChannelImportOperation.findUniqueOrThrow({
        where: { id: claim.id },
      });
    expect(completed).toMatchObject({
      status: 'SUCCESS',
      inviteEncrypted: null,
      inviteIv: null,
      inviteAuthTag: null,
      dueAt: null,
    });
    expect(privateChannelImportStatus(completed)).toEqual({
      id: operation.id,
      status: 'SUCCESS',
      canCancel: false,
      channelId,
      createdAt: completed.createdAt.toISOString(),
      updatedAt: completed.updatedAt.toISOString(),
    });
  });

  it('rejects foreign claim coordinates and skips revoked members before work', async () => {
    const pending = await enqueue({ checkOnly: true });
    expect(privateChannelImportStatus(pending).canCancel).toBe(false);
    const claim = await requireClaim();
    await expect(
      checkPrivateChannelImportClaim(second, {
        ...claim,
        ...foreign,
      }),
    ).rejects.toBeInstanceOf(PrivateChannelImportClaimLost);

    await db.workspaceMember.deleteMany({
      where: { workspaceId: scope.workspaceId, userId: scope.actorUserId },
    });
    await expect(
      checkPrivateChannelImportClaim(second, claim),
    ).rejects.toBeInstanceOf(PrivateChannelImportAccessRevoked);
    await expect(
      db.$transaction((tx) => assertLivePrivateChannelImport(tx, claim, true)),
    ).rejects.toBeInstanceOf(PrivateChannelImportAccessRevoked);
    await db.$transaction((tx) =>
      checkpointPrivateChannelImport(tx, claim, {
        status: 'FAILED',
        errorCode: 'ACCESS_REVOKED',
      }),
    );
    const result =
      await db.telegramPrivateChannelImportOperation.findUniqueOrThrow({
        where: { id: claim.id },
        select: privateChannelImportStatusSelect,
      });
    expect(privateChannelImportStatus(result)).toMatchObject({
      status: 'FAILED',
      canCancel: false,
      errorCode: 'ACCESS_REVOKED',
    });
  });

  it('prunes old terminal rows in a bounded scoped batch and keeps live operations', async () => {
    const active = await enqueue();
    const now = await readTelegramImportClock(db);
    const old = new Date(now.getTime() - 3 * 24 * 60 * 60_000);
    const makeCompleted = (
      scope: PrivateChannelImportScope,
      index: number,
    ) => ({
      ...scope,
      clientCommandId: randomUUID(),
      inputDigest: randomBytes(32).toString('hex'),
      status: 'CANCELLED' as const,
      updatedAt: new Date(old.getTime() + index),
      expiresAt: old,
    });
    await db.telegramPrivateChannelImportOperation.createMany({
      data: [
        ...Array.from({ length: 45 }, (_, index) =>
          makeCompleted(scope, index),
        ),
        makeCompleted(foreign, 0),
      ],
    });
    const prune = () =>
      db.$transaction(async (tx) => {
        await lockPrivateChannelImportScope(tx, scope);
        await prunePrivateChannelImportHistory(tx, scope, now);
      });
    const terminalCount = (scope: PrivateChannelImportScope) =>
      db.telegramPrivateChannelImportOperation.count({
        where: { ...scope, status: 'CANCELLED' },
      });
    await prune();
    await expect(terminalCount(scope)).resolves.toBe(25);
    await prune();
    await expect(terminalCount(scope)).resolves.toBe(20);
    await expect(terminalCount(foreign)).resolves.toBe(1);
    await expect(nextPrivateChannelImportDue(db)).resolves.toMatchObject({
      dueAt: active.dueAt, dbNow: expect.any(Date),
      });
  });
});
