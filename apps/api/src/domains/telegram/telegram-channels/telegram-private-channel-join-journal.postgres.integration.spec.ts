import { randomBytes, randomUUID } from 'node:crypto';
import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { REVOKED_TELEGRAM_SESSION_MESSAGE } from '@api/telegram/shared/mtproto/telegram-session-errors';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  type PrivateChannelJoinClaim,
  TelegramPrivateChannelJoinJournalService,
} from './telegram-private-channel-join-journal.service';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;
type JoinInput = Parameters<
  TelegramPrivateChannelJoinJournalService['claimStart']
>[0];

integration('Private Telegram join journal in isolated PostgreSQL', () => {
  let db: PrismaClient;
  let independent: PrismaClient;
  let journal: TelegramPrivateChannelJoinJournalService;
  let concurrent: TelegramPrivateChannelJoinJournalService;
  let input: JoinInput;
  let other: JoinInput;
  let workspaceIds: string[];
  let userIds: string[];

  beforeAll(() => {
    const url = new URL(databaseUrl!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !['postgres:', 'postgresql:'].includes(url.protocol)
    ) {
      throw new Error('Private join journal tests require a local scratch DB');
    }
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
    independent = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
    const encryption = new TokenEncryptionService(
      new ConfigService({
        BOT_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 71).toString('base64'),
      }),
    );
    journal = new TelegramPrivateChannelJoinJournalService(
      db as unknown as PrismaService,
      encryption,
    );
    concurrent = new TelegramPrivateChannelJoinJournalService(
      independent as unknown as PrismaService,
      encryption,
    );
  });

  function connection(workspaceId: string, telegramUserId: string) {
    return db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        label: 'Synthetic Telegram connection',
        status: 'connected',
        telegramUserId,
        apiId: '1',
        apiHashEncrypted: randomUUID(),
        apiHashIv: randomUUID(),
        apiHashAuthTag: randomUUID(),
        sessionEncrypted: randomUUID(),
        sessionIv: randomUUID(),
        sessionAuthTag: randomUUID(),
      },
    });
  }

  async function scope() {
    const workspace = await db.workspace.create({
      data: { name: 'Isolated join journal workspace' },
    });
    workspaceIds.push(workspace.id);
    const user = await db.user.create({
      data: {
        name: 'Synthetic join actor',
        email: `${randomUUID()}@example.invalid`,
        passwordHash: 'unusable-test-fixture',
      },
    });
    userIds.push(user.id);
    await db.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: user.id },
    });
    return { workspaceId: workspace.id, actorUserId: user.id };
  }

  async function requireClaim(
    params = input,
  ): Promise<PrivateChannelJoinClaim> {
    const claim = await journal.claimStart(params);
    if (!claim)
      throw new Error('Expected to obtain the synthetic invite claim');
    return claim;
  }

  beforeEach(async () => {
    workspaceIds = [];
    userIds = [];
    const telegramUserId = (
      1n + BigInt(`0x${randomBytes(7).toString('hex')}`)
    ).toString();
    const inviteHash = `Aa${randomBytes(16).toString('base64url')}`;
    const local = await scope();
    const foreign = await scope();
    input = {
      ...local,
      verifiedTelegramUserId: telegramUserId,
      inviteHash,
      account: await connection(local.workspaceId, telegramUserId),
    };
    other = {
      ...foreign,
      verifiedTelegramUserId: telegramUserId,
      inviteHash,
      account: await connection(foreign.workspaceId, telegramUserId),
    };
  });

  afterEach(async () => {
    await db.telegramPrivateChannelJoinJournal.deleteMany({
      where: { workspaceId: { in: workspaceIds } },
    });
    await db.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  afterAll(async () => {
    await Promise.all([db?.$disconnect(), independent?.$disconnect()]);
  });

  it('does not initialize the fingerprint key while reading or confirming an untracked invite', async () => {
    const marker = await db.telegramPrivateChannelJoinKey.findUnique({
      where: { id: 1 },
    });
    await expect(journal.findScopedBinding(input)).resolves.toBeNull();
    await expect(
      journal.confirmMembership({ ...input, telegramChatId: '91348' }),
    ).resolves.toBe(false);
    await expect(
      db.telegramPrivateChannelJoinKey.findUnique({ where: { id: 1 } }),
    ).resolves.toEqual(marker);
  });

  it('rejects a different digest key and preserves the original claim and reconciliation', async () => {
    const claim = await requireClaim();
    await expect(
      journal.settleStarted(claim, { phase: 'UNKNOWN' }),
    ).resolves.toBe(true);
    const rotated = new TelegramPrivateChannelJoinJournalService(
      independent as unknown as PrismaService,
      new TokenEncryptionService(
        new ConfigService({
          BOT_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
        }),
      ),
    );
    const proof = { ...input, telegramChatId: '91348' };
    await expect(rotated.claimStart(input)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(rotated.findScopedBinding(input)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(rotated.confirmMembership(proof)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(journal.findScopedBinding(input)).resolves.toEqual({
      telegramUserId: input.verifiedTelegramUserId,
      accountId: input.account.id,
    });
    await expect(journal.confirmMembership(proof)).resolves.toBe(true);
    await expect(
      db.telegramPrivateChannelJoinJournal.findMany({
        where: { workspaceId: input.workspaceId },
        select: { phase: true, telegramChatId: true },
      }),
    ).resolves.toEqual([
      { phase: 'CONFIRMED', telegramChatId: proof.telegramChatId },
    ]);
  });

  it('grants one cross-workspace claim and stores opaque proof that survives connection deletion', async () => {
    const results = await Promise.all([
      journal.claimStart(input),
      concurrent.claimStart(other),
    ]);
    const claimed = results.filter((claim) => claim !== null);
    expect(claimed).toHaveLength(1);
    const [winner] = claimed;
    const loser = winner.workspaceId === input.workspaceId ? other : input;
    const original =
      await db.telegramPrivateChannelJoinJournal.findUniqueOrThrow({
        where: { id: winner.id },
      });
    expect(original).toMatchObject({
      phase: 'STARTED',
      telegramUserId: input.verifiedTelegramUserId,
      workspaceId: winner.workspaceId,
    });
    expect(original.inviteDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(original)).not.toContain(input.inviteHash);
    expect(JSON.stringify(original)).not.toContain(
      input.account.sessionEncrypted,
    );
    await expect(
      concurrent.settleStarted(
        { ...winner, workspaceId: loser.workspaceId },
        { phase: 'REJECTED' },
      ),
    ).resolves.toBe(false);
    await db.workspace.delete({ where: { id: winner.workspaceId } });
    await expect(concurrent.claimStart(loser)).resolves.toBeNull();
    await expect(
      db.telegramPrivateChannelJoinJournal.findUniqueOrThrow({
        where: { id: winner.id },
        select: { phase: true },
      }),
    ).resolves.toEqual({ phase: 'STARTED' });
  });

  it.each(['UNKNOWN', 'PENDING_APPROVAL'] as const)(
    'keeps %s until the exact invite verifies membership for the original actor',
    async (phase) => {
      const claim = await requireClaim();
      await expect(journal.settleStarted(claim, { phase })).resolves.toBe(true);
      const proof = { ...input, telegramChatId: '95422' };
      await expect(concurrent.claimStart(input)).resolves.toBeNull();
      await expect(
        concurrent.confirmMembership({ ...other, telegramChatId: '95422' }),
      ).resolves.toBe(false);
      await expect(
        concurrent.confirmMembership({
          ...proof,
          inviteHash: input.inviteHash.toLowerCase(),
        }),
      ).resolves.toBe(false);
      const alias = await connection(
        input.workspaceId,
        input.verifiedTelegramUserId,
      );
      await expect(
        concurrent.confirmMembership({ ...proof, account: alias }),
      ).resolves.toBe(true);
      await expect(
        journal.settleStarted(claim, { phase: 'REJECTED' }),
      ).resolves.toBe(false);
      await expect(
        concurrent.confirmMembership({ ...proof, telegramChatId: '11222' }),
      ).resolves.toBe(false);
      await expect(
        db.telegramPrivateChannelJoinJournal.findUniqueOrThrow({
          where: { id: claim.id },
          select: { phase: true, accountId: true, telegramChatId: true },
        }),
      ).resolves.toEqual({
        phase: 'CONFIRMED',
        accountId: input.account.id,
        telegramChatId: '95422',
      });
    },
  );

  it('renews a definite rejection only for its original account and fences the old token', async () => {
    const first = await requireClaim();
    await expect(
      journal.settleStarted(first, { phase: 'REJECTED' }),
    ).resolves.toBe(true);
    const alias = await connection(
      input.workspaceId,
      input.verifiedTelegramUserId,
    );
    await expect(
      concurrent.claimStart({ ...input, account: alias }),
    ).resolves.toBeNull();
    await expect(concurrent.claimStart(other)).resolves.toBeNull();
    const next = await requireClaim();
    expect(next.id).toBe(first.id);
    expect(next.token).not.toBe(first.token);
    await expect(
      concurrent.settleStarted(first, { phase: 'UNKNOWN' }),
    ).resolves.toBe(false);
    await expect(
      journal.settleStarted(next, {
        phase: 'CONFIRMED',
        telegramChatId: '-10092344',
      }),
    ).resolves.toBe(true);
    await expect(concurrent.claimStart(input)).resolves.toBeNull();
  });

  it('binds the actor and invite to the first Telegram identity after an uncertain dispatch', async () => {
    await expect(journal.findScopedBinding(input)).resolves.toBeNull();
    const first = await requireClaim();
    await expect(
      journal.settleStarted(first, { phase: 'UNKNOWN' }),
    ).resolves.toBe(true);
    const verifiedTelegramUserId = `${input.verifiedTelegramUserId}1`;
    const next = {
      ...input,
      verifiedTelegramUserId,
      account: await connection(input.workspaceId, verifiedTelegramUserId),
    };
    await expect(concurrent.findScopedBinding(next)).resolves.toEqual({
      telegramUserId: input.verifiedTelegramUserId,
      accountId: input.account.id,
    });
    await expect(concurrent.findScopedBinding(other)).resolves.toBeNull();
    await expect(concurrent.claimStart(next)).resolves.toBeNull();
    await expect(
      concurrent.confirmMembership({ ...next, telegramChatId: '81949' }),
    ).resolves.toBe(false);
    await expect(
      db.telegramPrivateChannelJoinJournal.findMany({
        where: { workspaceId: input.workspaceId },
        select: { phase: true, telegramUserId: true },
      }),
    ).resolves.toEqual([
      { phase: 'UNKNOWN', telegramUserId: input.verifiedTelegramUserId },
    ]);
  });

  it('marks a confirmed pre-dispatch revocation only on the current active connection', async () => {
    const updated = await db.telegramUserAccountIntegration.update({
      where: { id: input.account.id },
      data: { sessionEncrypted: randomUUID() },
    });
    const connectionStatus = () =>
      db.telegramUserAccountIntegration.findUniqueOrThrow({
        where: { id: input.account.id },
        select: { status: true, lastErrorMessage: true },
      });
    await expect(concurrent.markPreDispatchRevoked(input)).resolves.toBe(false);
    await expect(connectionStatus()).resolves.toEqual({
      status: 'connected',
      lastErrorMessage: null,
    });

    const membership = {
      workspaceId: input.workspaceId,
      userId: input.actorUserId,
    };
    await db.workspaceMember.deleteMany({ where: membership });
    const current = { ...input, account: updated };
    await expect(concurrent.markPreDispatchRevoked(current)).resolves.toBe(
      false,
    );
    await expect(connectionStatus()).resolves.toEqual({
      status: 'connected',
      lastErrorMessage: null,
    });

    await db.workspaceMember.create({ data: membership });
    await expect(concurrent.markPreDispatchRevoked(current)).resolves.toBe(
      true,
    );
    await expect(connectionStatus()).resolves.toEqual({
      status: 'error',
      lastErrorMessage: REVOKED_TELEGRAM_SESSION_MESSAGE,
    });
    await expect(concurrent.markPreDispatchRevoked(current)).resolves.toBe(
      false,
    );
  });

  it('rejects stale connection snapshots, a different remote identity, and removed members before STARTED', async () => {
    const updated = await db.telegramUserAccountIntegration.update({
      where: { id: input.account.id },
      data: { sessionEncrypted: randomUUID() },
    });
    await expect(journal.claimStart(input)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(
      journal.claimStart({
        ...input,
        account: updated,
        verifiedTelegramUserId: `${input.verifiedTelegramUserId}1`,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await db.workspaceMember.deleteMany({
      where: { workspaceId: input.workspaceId, userId: input.actorUserId },
    });
    await expect(
      journal.claimStart({ ...input, account: updated }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      db.telegramPrivateChannelJoinJournal.count({
        where: { workspaceId: input.workspaceId },
      }),
    ).resolves.toBe(0);
  });

  it('requires a current connection and live member to reconcile a prior claim', async () => {
    const claim = await requireClaim();
    const proof = { ...input, telegramChatId: '91348' };
    const updated = await db.telegramUserAccountIntegration.update({
      where: { id: input.account.id },
      data: { sessionEncrypted: randomUUID() },
    });
    await expect(concurrent.confirmMembership(proof)).rejects.toBeInstanceOf(
      ConflictException,
    );
    const currentProof = { ...proof, account: updated };
    const membership = {
      workspaceId: input.workspaceId,
      userId: input.actorUserId,
    };
    await db.workspaceMember.deleteMany({ where: membership });
    await expect(
      concurrent.confirmMembership(currentProof),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      db.telegramPrivateChannelJoinJournal.findUniqueOrThrow({
        where: { id: claim.id },
        select: { phase: true, telegramChatId: true },
      }),
    ).resolves.toEqual({ phase: 'STARTED', telegramChatId: null });
    await db.workspaceMember.create({ data: membership });
    await expect(concurrent.confirmMembership(currentProof)).resolves.toBe(
      true,
    );
  });
});
