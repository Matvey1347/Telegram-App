import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  admitManualSync,
  assertManualSyncLive,
  cancelManualSync,
  checkpointManualSyncTarget,
  claimManualSyncTarget,
  MANUAL_SYNC_MAX_ATTEMPTS,
  ManualSyncAccessRevoked,
  ManualSyncClaimLost,
  nextManualSyncDue,
  recordManualSyncAccountCooldown,
  type ManualSyncScope,
} from './telegram-manual-sync-operation.store';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

integration(
  'Durable manual public-info synchronization store on PostgreSQL',
  () => {
    let db: PrismaClient;
    let second: PrismaClient;
    let scope: ManualSyncScope;
    let teammate: ManualSyncScope;
    let foreign: ManualSyncScope;
    let accountId: string;
    let foreignAccountId: string;
    let channelIds: string[];
    let archivedId: string;
    let unlinkedId: string;
    let inactiveId: string;

    jest.setTimeout(30_000);

    beforeAll(() => {
      const url = new URL(databaseUrl!);
      if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
        throw new Error(
          'Manual sync tests require an isolated localhost PostgreSQL database',
        );
      db = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url.toString() }),
      });
      second = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url.toString() }),
      });
    });

    async function makeAccount(workspaceId: string) {
      return (
        await db.telegramUserAccountIntegration.create({
          data: {
            workspaceId,
            label: 'Synthetic account',
            apiId: '1',
            apiHashEncrypted: 'fixture',
            apiHashIv: 'fixture',
            apiHashAuthTag: 'fixture',
            status: 'connected',
            isActive: true,
            telegramUserId:
              String(Date.now()) +
              String(Math.floor(Math.random() * 1_000_000)),
          },
        })
      ).id;
    }

    async function makeChannel(
      options: {
        workspaceId?: string;
        accountId?: string;
        link?: boolean;
        active?: boolean;
        archived?: boolean;
        usernameOnly?: boolean;
      } = {},
    ) {
      const workspaceId = options.workspaceId ?? scope.workspaceId;
      const id = randomUUID();
      const channel = await db.telegramChannel.create({
        data: {
          id,
          workspaceId,
          title: 'Synthetic channel ' + id,
          username: 'fixture_' + id.replaceAll('-', ''),
          telegramChatId: options.usernameOnly
            ? null
            : String(Date.now()) +
              String(Math.floor(Math.random() * 1_000_000)),
          isActive: options.active ?? true,
          archivedAt: options.archived ? new Date() : null,
          autoSyncEnabled: false,
        },
      });
      if (options.link !== false)
        await db.telegramChannelAdminLink.create({
          data: {
            workspaceId,
            telegramChannelId: channel.id,
            telegramUserAccountIntegrationId: options.accountId ?? accountId,
          },
        });
      return channel.id;
    }

    beforeEach(async () => {
      const [workspace, foreignWorkspace, actor, otherActor] =
        await Promise.all([
          db.workspace.create({ data: { name: 'Manual sync fixture' } }),
          db.workspace.create({
            data: { name: 'Foreign manual sync fixture' },
          }),
          db.user.create({
            data: {
              email: randomUUID() + '@example.invalid',
              name: 'Manual sync actor',
              passwordHash: 'unusable-fixture',
            },
          }),
          db.user.create({
            data: {
              email: randomUUID() + '@example.invalid',
              name: 'Other actor',
              passwordHash: 'unusable-fixture',
            },
          }),
        ]);
      scope = { workspaceId: workspace.id, actorUserId: actor.id };
      teammate = { workspaceId: workspace.id, actorUserId: otherActor.id };
      foreign = { workspaceId: foreignWorkspace.id, actorUserId: actor.id };
      await db.workspaceMember.createMany({
        data: [scope, teammate, foreign].map(
          ({ workspaceId, actorUserId }) => ({
            workspaceId,
            userId: actorUserId,
            role: 'admin',
          }),
        ),
      });
      accountId = await makeAccount(scope.workspaceId);
      foreignAccountId = await makeAccount(foreign.workspaceId);
      channelIds = [await makeChannel(), await makeChannel()];
      archivedId = await makeChannel({ archived: true });
      inactiveId = await makeChannel({ active: false });
      unlinkedId = await makeChannel({ link: false });
      await makeChannel({
        workspaceId: foreign.workspaceId,
        accountId: foreignAccountId,
      });
    });

    afterEach(async () => {
      await db.workspace.deleteMany({
        where: { id: { in: [scope.workspaceId, foreign.workspaceId] } },
      });
      await db.user.deleteMany({
        where: { id: { in: [scope.actorUserId, teammate.actorUserId] } },
      });
    });

    afterAll(async () => {
      await Promise.all([db?.$disconnect(), second?.$disconnect()]);
    });

    const workspaceInput = () => ({
      clientCommandId: randomUUID(),
      scope: 'WORKSPACE' as const,
    });
    const channelInput = (channelId: string) => ({
      clientCommandId: randomUUID(),
      scope: 'CHANNEL' as const,
      channelId,
    });

    it('preserves the H-A default and fingerprint, and rejects reuse of a receipt for another section', async () => {
      const input = channelInput(channelIds[0]);
      const hash = createHash('sha256')
        .update(
          JSON.stringify({
            scope: input.scope,
            requestedChannelId: input.channelId,
            requestedAccountId: null,
            section: 'publicInfo',
          }),
        )
        .digest('hex');
      const id = randomUUID();
      // Literal H-A insert shape: no section or stats marker is known to
      // the old Prisma client. The migration defaults must preserve replay.
      await db.$executeRaw`
        INSERT INTO "TelegramManualSyncOperation"
          ("id", "workspaceId", "actorUserId", "clientCommandId", "requestHash", "scope", "requestedChannelId")
        VALUES (${id}, ${scope.workspaceId}, ${scope.actorUserId}, ${input.clientCommandId}::uuid, ${hash}, 'CHANNEL', ${input.channelId})
      `;
      const targetId = randomUUID();
      const channel = await db.telegramChannel.findUniqueOrThrow({
        where: { id: input.channelId },
      });
      await db.$executeRaw`
        INSERT INTO "TelegramManualSyncTarget"
          ("id", "operationId", "channelId", "channelTitle", "expectedChatId", "expectedUsername", "dueAt", "updatedAt")
        VALUES (${targetId}, ${id}, ${channel.id}, ${channel.title}, ${channel.telegramChatId}, ${channel.username}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      `;
      expect(
        await db.telegramManualSyncOperation.findUniqueOrThrow({
          where: { id },
        }),
      ).toMatchObject({ section: 'PUBLIC_INFO', requestHash: hash });
      const rowPUBLIC_INFO =
        await db.telegramManualSyncTarget.findUniqueOrThrow({
          where: { id: targetId },
        });
      expect(rowPUBLIC_INFO.dueAt).toBeInstanceOf(Date);
      expect(rowPUBLIC_INFO).toMatchObject({
        section: 'PUBLIC_INFO',
        statsDueAt: null,
      });
      await expect(admitManualSync(db as never, scope, input)).resolves.toBe(
        id,
      );
      await expect(
        admitManualSync(second as never, scope, {
          ...input,
          section: 'PUBLIC_INFO',
        }),
      ).resolves.toBe(id);
      await expect(
        admitManualSync(db as never, scope, {
          ...input,
          section: 'BROADCAST_STATS',
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      const stats = {
        ...channelInput(channelIds[0]),
        section: 'BROADCAST_STATS' as const,
      };
      const [first, replay] = await Promise.all([
        admitManualSync(db as never, scope, stats),
        admitManualSync(second as never, scope, stats),
      ]);
      expect(replay).toBe(first);
      await expect(
        admitManualSync(db as never, scope, {
          ...stats,
          section: 'PUBLIC_INFO',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(
        await db.telegramManualSyncOperation.findUniqueOrThrow({
          where: { id: first },
        }),
      ).toMatchObject({ section: 'BROADCAST_STATS' });
      const manifest = await db.telegramManualSyncTarget.findMany({
        where: { operationId: first },
      });
      expect(manifest).toHaveLength(1);
      expect(manifest[0].statsDueAt).toBeInstanceOf(Date);
      expect(manifest[0]).toMatchObject({
        section: 'BROADCAST_STATS',
        dueAt: null,
      });
      await expect(
        db.telegramManualSyncTarget.update({
          where: { id: manifest[0].id },
          data: { section: 'PUBLIC_INFO', dueAt: new Date(), statsDueAt: null },
        }),
      ).rejects.toThrow();
    });

    it('isolates stats due work from H-A claim and wake SQL, fences section and takeover, and tolerates old cancellation', async () => {
      const op = await admitManualSync(db as never, scope, {
        ...workspaceInput(),
        section: 'BROADCAST_STATS',
      });
      const oldDue = await db.telegramManualSyncTarget.findFirst({
        where: { dueAt: { not: null } },
        orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
        select: { dueAt: true },
      });
      expect(oldDue).toBeNull();
      const oldClaimCandidate = await second.$queryRaw<{ id: string }[]>`
        SELECT target."id" FROM "TelegramManualSyncTarget" target
        JOIN "TelegramManualSyncOperation" operation ON operation."id" = target."operationId"
        WHERE target."dueAt" <= (statement_timestamp() AT TIME ZONE 'UTC')
          AND operation."cancelledAt" IS NULL
        ORDER BY target."dueAt", target."id" LIMIT 1 FOR UPDATE OF target SKIP LOCKED
      `;
      expect(oldClaimCandidate).toEqual([]);
      expect(await nextManualSyncDue(db)).toMatchObject({ dueAt: expect.any(Date), dbNow: expect.any(Date) });
      const first = (await claimManualSyncTarget(db))!;
      expect(first.dueAt).toBeInstanceOf(Date);
      expect(first).toMatchObject({
        operationId: op,
        section: 'BROADCAST_STATS',
        attempts: 1,
      });
      await expect(
        second.$transaction((tx) =>
          assertManualSyncLive(tx, { ...first, section: 'PUBLIC_INFO' }),
        ),
      ).rejects.toBeInstanceOf(ManualSyncClaimLost);
      await second.telegramManualSyncTarget.update({
        where: { id: first.id },
        data: { statsDueAt: new Date(Date.now() - 1000) },
      });
      const winner = (await claimManualSyncTarget(second))!;
      expect(winner).toMatchObject({
        id: first.id,
        section: 'BROADCAST_STATS',
        attempts: 2,
      });
      await expect(
        db.$transaction((tx) =>
          checkpointManualSyncTarget(tx, first, { status: 'SUCCESS' }),
        ),
      ).rejects.toBeInstanceOf(ManualSyncClaimLost);
      await second.$transaction(async (tx) => {
        await assertManualSyncLive(tx, winner);
        await checkpointManualSyncTarget(tx, winner, { status: 'SUCCESS' });
      });
      expect(
        await db.telegramManualSyncTarget.findUniqueOrThrow({
          where: { id: first.id },
        }),
      ).toMatchObject({
        status: 'SUCCESS',
        dueAt: null,
        statsDueAt: null,
        claimToken: null,
      });

      const other = (await claimManualSyncTarget(second))!;
      expect(other).toMatchObject({
        operationId: op,
        section: 'BROADCAST_STATS',
      });
      // Old cancellation updates status, old dueAt and token but cannot
      // clear statsDueAt. Terminal status must hide this leftover marker.
      await db.$transaction(async (tx) => {
        await tx.telegramManualSyncTarget.updateMany({
          where: { operationId: op, status: { in: ['PENDING', 'RUNNING'] } },
          data: { status: 'CANCELLED', dueAt: null, claimToken: null },
        });
        await tx.telegramManualSyncOperation.update({
          where: { id: op },
          data: { cancelledAt: new Date() },
        });
      });
      const rowCANCELLED = await db.telegramManualSyncTarget.findUniqueOrThrow({
        where: { id: other.id },
      });
      expect(rowCANCELLED.statsDueAt).toBeInstanceOf(Date);
      expect(rowCANCELLED).toMatchObject({
        status: 'CANCELLED',
        dueAt: null,
        claimToken: null,
      });
      expect(await nextManualSyncDue(db)).toBeNull();
      expect(await claimManualSyncTarget(second)).toBeNull();
      await expect(
        second.$transaction((tx) => assertManualSyncLive(tx, other)),
      ).rejects.toBeInstanceOf(ManualSyncClaimLost);
    });

    it('finds the earliest of both sections and keeps stats retries and new cancellation in their own lane', async () => {
      const stats = await admitManualSync(db as never, scope, {
        ...channelInput(channelIds[0]),
        section: 'BROADCAST_STATS',
      });
      const publicInfo = await admitManualSync(
        db as never,
        scope,
        channelInput(channelIds[1]),
      );
      const earlier = new Date(Date.now() - 1000);
      await db.telegramManualSyncTarget.updateMany({
        where: { operationId: stats },
        data: { statsDueAt: earlier },
      });
      expect(await nextManualSyncDue(db)).toMatchObject({ dueAt: earlier, dbNow: expect.any(Date) });
      const claim = (await claimManualSyncTarget(db))!;
      expect(claim).toMatchObject({
        operationId: stats,
        section: 'BROADCAST_STATS',
      });
      await db.$transaction((tx) =>
        checkpointManualSyncTarget(tx, claim, {
          status: 'PENDING',
          retryAfterMs: 120_000,
          refundAttempt: true,
        }),
      );
      const rowPENDING = await db.telegramManualSyncTarget.findUniqueOrThrow({
        where: { id: claim.id },
      });
      expect(rowPENDING.statsDueAt).toBeInstanceOf(Date);
      expect(rowPENDING).toMatchObject({
        status: 'PENDING',
        dueAt: null,
        attempts: 0,
        claimToken: null,
      });
      const next = (await claimManualSyncTarget(db))!;
      expect(next).toMatchObject({
        operationId: publicInfo,
        section: 'PUBLIC_INFO',
      });
      await cancelManualSync(db as never, scope, publicInfo);
      await cancelManualSync(db as never, scope, stats);
      expect(
        await db.telegramManualSyncTarget.findUniqueOrThrow({
          where: { id: claim.id },
        }),
      ).toMatchObject({ status: 'CANCELLED', dueAt: null, statsDueAt: null });
      expect(await nextManualSyncDue(db)).toBeNull();
    });

    it('accepts one concurrent command, freezes active admin-linked channels including auto-disabled, and replays after archive', async () => {
      const input = workspaceInput();
      const [first, replay] = await Promise.all([
        admitManualSync(db as never, scope, input),
        admitManualSync(second as never, scope, {
          ...input,
          clientCommandId: input.clientCommandId.toUpperCase(),
        }),
      ]);
      expect(replay).toBe(first);
      const targets = await db.telegramManualSyncTarget.findMany({
        where: { operationId: first },
      });
      expect(targets.map(({ channelId }) => channelId).sort()).toEqual(
        [...channelIds].sort(),
      );
      expect(
        targets.every(
          ({ status, dueAt }) => status === 'PENDING' && dueAt instanceof Date,
        ),
      ).toBe(true);
      await db.telegramChannel.update({
        where: { id: channelIds[0] },
        data: { archivedAt: new Date() },
      });
      const added = await makeChannel();
      await expect(
        admitManualSync(second as never, scope, input),
      ).resolves.toBe(first);
      expect(
        await db.telegramManualSyncTarget.findMany({
          where: { operationId: first, channelId: added },
        }),
      ).toEqual([]);
      await expect(
        admitManualSync(db as never, scope, {
          ...input,
          scope: 'CHANNEL',
          channelId: channelIds[1],
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        admitManualSync(db as never, scope, {
          ...input,
          telegramUserAccountId: accountId,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(await db.telegramManualSyncOperation.count({ where: scope })).toBe(
        1,
      );
    });

    it('rejects ineligible channels, cross-workspace account and unlinked explicit account, and isolates cancellation', async () => {
      for (const id of [archivedId, inactiveId, unlinkedId])
        await expect(
          admitManualSync(db as never, scope, channelInput(id)),
        ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        admitManualSync(db as never, scope, {
          ...channelInput(channelIds[0]),
          telegramUserAccountId: foreignAccountId,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      const unlinkedAccount = await makeAccount(scope.workspaceId);
      await expect(
        admitManualSync(db as never, scope, {
          ...channelInput(channelIds[0]),
          telegramUserAccountId: unlinkedAccount,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        admitManualSync(db as never, foreign, channelInput(channelIds[0])),
      ).rejects.toBeInstanceOf(NotFoundException);
      const op = await admitManualSync(db as never, scope, {
        ...channelInput(channelIds[0]),
        telegramUserAccountId: accountId,
      });
      await expect(
        cancelManualSync(second as never, teammate, op),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        cancelManualSync(second as never, foreign, op),
      ).rejects.toBeInstanceOf(NotFoundException);
      const notMember = { ...scope, actorUserId: randomUUID() };
      await expect(
        admitManualSync(db as never, notMember, workspaceInput()),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        cancelManualSync(second as never, notMember, op),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('serializes the maximum three active operations across distinct concurrent commands, retaining replay', async () => {
      const inputs = Array.from({ length: 4 }, (_, index) => ({
        ...workspaceInput(),
        section:
          index % 2 === 0
            ? ('PUBLIC_INFO' as const)
            : ('BROADCAST_STATS' as const),
      }));
      const outcomes = await Promise.allSettled(
        inputs.map((input, index) =>
          admitManualSync((index % 2 ? second : db) as never, scope, input),
        ),
      );
      expect(
        outcomes.filter(({ status }) => status === 'fulfilled'),
      ).toHaveLength(3);
      const rejected = outcomes.filter(({ status }) => status === 'rejected');
      expect(rejected).toHaveLength(1);
      const reason: unknown = (rejected[0] as PromiseRejectedResult).reason;
      expect(reason).toBeInstanceOf(ConflictException);
      const acceptedIndex = outcomes.findIndex(
        ({ status }) => status === 'fulfilled',
      );
      const accepted = outcomes[
        acceptedIndex
      ] as PromiseFulfilledResult<string>;
      await expect(
        admitManualSync(db as never, scope, inputs[acceptedIndex]),
      ).resolves.toBe(accepted.value);
      await cancelManualSync(second as never, scope, accepted.value);
      await expect(
        admitManualSync(db as never, scope, workspaceInput()),
      ).resolves.toEqual(expect.any(String));
    });

    it('creates an empty receipt with no due work, rejecting more than 1000 frozen targets instead of truncating', async () => {
      await db.telegramChannelAdminLink.deleteMany({
        where: { workspaceId: scope.workspaceId },
      });
      const empty = await admitManualSync(db as never, scope, workspaceInput());
      expect(
        await db.telegramManualSyncTarget.count({
          where: { operationId: empty },
        }),
      ).toBe(0);
      expect(await nextManualSyncDue(db)).toBeNull();
      const extra = Array.from({ length: 1001 }, () => randomUUID());
      await db.telegramChannel.createMany({
        data: extra.map((id) => ({
          id,
          workspaceId: scope.workspaceId,
          title: 'Synthetic ' + id,
          autoSyncEnabled: false,
        })),
      });
      await db.telegramChannelAdminLink.createMany({
        data: extra.map((id) => ({
          workspaceId: scope.workspaceId,
          telegramChannelId: id,
          telegramUserAccountIntegrationId: accountId,
        })),
      });
      await expect(
        admitManualSync(db as never, scope, workspaceInput()),
      ).rejects.toThrow('at most 1000');
      expect(await db.telegramManualSyncOperation.count({ where: scope })).toBe(
        1,
      );
      expect(await nextManualSyncDue(db)).toBeNull();
      await db.telegramChannelAdminLink.deleteMany({
        where: { workspaceId: scope.workspaceId, telegramChannelId: extra[0] },
      });
      const accepted = await admitManualSync(
        db as never,
        scope,
        workspaceInput(),
      );
      expect(
        await db.telegramManualSyncTarget.count({
          where: { operationId: accepted },
        }),
      ).toBe(1000);
    });

    it('claims separate target rows across two workers and fences a late result after takeover', async () => {
      const op = await admitManualSync(db as never, scope, workspaceInput());
      const [first, secondClaim] = await Promise.all([
        claimManualSyncTarget(db),
        claimManualSyncTarget(second),
      ]);
      expect(first).not.toBeNull();
      expect(secondClaim).not.toBeNull();
      expect(first!.id).not.toBe(secondClaim!.id);
      expect(first!.operationId).toBe(op);
      expect(secondClaim!.operationId).toBe(op);
      await db.$transaction(async (tx) => {
        await assertManualSyncLive(tx, first!);
        await tx.telegramChannel.update({
          where: { id: first!.channelId },
          data: { currentSubscribersCount: 42 },
        });
        await checkpointManualSyncTarget(tx, first!, {
          status: 'SUCCESS',
          result: { updated: true },
        });
      });
      await second.telegramManualSyncTarget.update({
        where: { id: secondClaim!.id },
        data: { dueAt: new Date(Date.now() - 1_000) },
      });
      const winner = await claimManualSyncTarget(db);
      expect(winner).toMatchObject({ id: secondClaim!.id, attempts: 2 });
      expect(winner!.claimToken).not.toBe(secondClaim!.claimToken);
      await expect(
        second.$transaction((tx) => assertManualSyncLive(tx, secondClaim!)),
      ).rejects.toBeInstanceOf(ManualSyncClaimLost);
      await expect(
        second.$transaction((tx) =>
          checkpointManualSyncTarget(tx, secondClaim!, { status: 'SUCCESS' }),
        ),
      ).rejects.toBeInstanceOf(ManualSyncClaimLost);
      await db.$transaction(async (tx) => {
        await assertManualSyncLive(tx, winner!);
        await checkpointManualSyncTarget(tx, winner!, {
          status: 'PARTIAL',
          result: { code: 'INCOMPLETE' },
        });
      });
      expect(await nextManualSyncDue(db)).toBeNull();
      expect(
        await db.telegramManualSyncTarget.findMany({
          where: { operationId: op },
          select: { status: true },
        }),
      ).toEqual(
        expect.arrayContaining([{ status: 'SUCCESS' }, { status: 'PARTIAL' }]),
      );
    });

    it('serializes cancellation after a committed effect and fences an already-started read on pending targets', async () => {
      const op = await admitManualSync(db as never, scope, workspaceInput());
      const first = await claimManualSyncTarget(db);
      const other = await claimManualSyncTarget(second);
      let enter!: () => void;
      let release!: () => void;
      const entered = new Promise<void>((resolve) => {
        enter = resolve;
      });
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const effect = db.$transaction(async (tx) => {
        await assertManualSyncLive(tx, first!);
        await tx.telegramChannel.update({
          where: { id: first!.channelId },
          data: { currentSubscribersCount: 7 },
        });
        enter();
        await held;
        await checkpointManualSyncTarget(tx, first!, { status: 'SUCCESS' });
      });
      const earlyEffect = effect.then(() => 'completed');
      await Promise.race([entered, earlyEffect]);
      const cancel = cancelManualSync(second as never, scope, op);
      try {
        const result = await Promise.race([
          cancel.then(() => 'completed'),
          new Promise<'blocked'>((resolve) =>
            setTimeout(() => resolve('blocked'), 50),
          ),
        ]);
        expect(result).toBe('blocked');
      } finally {
        release();
        await effect;
        await cancel;
      }
      expect(
        await db.telegramManualSyncTarget.findUnique({
          where: { id: first!.id },
        }),
      ).toMatchObject({ status: 'SUCCESS' });
      expect(
        await db.telegramManualSyncTarget.findUnique({
          where: { id: other!.id },
        }),
      ).toMatchObject({ status: 'CANCELLED', dueAt: null });
      await expect(
        db.$transaction((tx) => assertManualSyncLive(tx, other!)),
      ).rejects.toBeInstanceOf(ManualSyncClaimLost);
      await expect(
        db.$transaction((tx) =>
          checkpointManualSyncTarget(tx, other!, { status: 'SUCCESS' }),
        ),
      ).rejects.toBeInstanceOf(ManualSyncClaimLost);
      expect(await nextManualSyncDue(db)).toBeNull();
    });

    it('fails closed for username-only targets and prevents writes after exact identity or actor revocation', async () => {
      const target = await makeChannel({ usernameOnly: true });
      const op = await admitManualSync(
        db as never,
        scope,
        channelInput(target),
      );
      const claim = await claimManualSyncTarget(db);
      expect(claim).toMatchObject({ operationId: op, expectedChatId: null });
      await expect(
        db.$transaction((tx) => assertManualSyncLive(tx, claim!)),
      ).rejects.toBeInstanceOf(ManualSyncAccessRevoked);
      await db.$transaction((tx) =>
        checkpointManualSyncTarget(tx, claim!, {
          status: 'FAILED',
          result: { code: 'IDENTITY_UNAVAILABLE' },
        }),
      );
      expect(
        await db.telegramChannel.findUnique({ where: { id: target } }),
      ).toMatchObject({ telegramChatId: null });
      expect(
        await db.telegramManualSyncTarget.findUnique({
          where: { id: claim!.id },
        }),
      ).toMatchObject({ status: 'FAILED' });
      // Identity established independently outside the old command permits
      // a new command, never a hidden change to the frozen manifest.
      await db.telegramChannel.update({
        where: { id: target },
        data: { telegramChatId: '12345678' },
      });
      const changed = await admitManualSync(
        db as never,
        scope,
        channelInput(target),
      );
      const identityClaim = await claimManualSyncTarget(db);
      expect(identityClaim).toMatchObject({
        operationId: changed,
        expectedChatId: '12345678',
      });
      await second.telegramChannel.update({
        where: { id: target },
        data: { telegramChatId: '87654321' },
      });
      await expect(
        db.$transaction((tx) => assertManualSyncLive(tx, identityClaim!)),
      ).rejects.toBeInstanceOf(ManualSyncAccessRevoked);
      await db.$transaction((tx) =>
        checkpointManualSyncTarget(tx, identityClaim!, {
          status: 'FAILED',
          result: { code: 'IDENTITY_CHANGED' },
        }),
      );

      await admitManualSync(db as never, scope, channelInput(channelIds[0]));
      const revoked = await claimManualSyncTarget(second);
      await db.workspaceMember.deleteMany({
        where: { workspaceId: scope.workspaceId, userId: scope.actorUserId },
      });
      await expect(
        second.$transaction((tx) => assertManualSyncLive(tx, revoked!)),
      ).rejects.toBeInstanceOf(ManualSyncAccessRevoked);
      await second.$transaction((tx) =>
        checkpointManualSyncTarget(tx, revoked!, {
          status: 'FAILED',
          result: { code: 'ACCESS_REVOKED' },
        }),
      );
      expect(await nextManualSyncDue(db)).toBeNull();
    });

    it('freezes explicit Telegram account identity and fences a same-integration relogin', async () => {
      const input = {
        ...channelInput(channelIds[0]),
        telegramUserAccountId: accountId,
      };
      const account = await db.telegramUserAccountIntegration.findUniqueOrThrow(
        {
          where: { id: accountId },
          select: { telegramUserId: true },
        },
      );
      const op = await admitManualSync(db as never, scope, input);
      expect(
        await db.telegramManualSyncOperation.findUnique({ where: { id: op } }),
      ).toMatchObject({
        requestedAccountId: accountId,
        requestedAccountTelegramUserId: account.telegramUserId,
      });
      const claim = await claimManualSyncTarget(db);
      expect(claim).toMatchObject({
        operationId: op,
        requestedAccountTelegramUserId: account.telegramUserId,
      });
      await expect(
        db.$transaction((tx) => assertManualSyncLive(tx, claim!)),
      ).resolves.toBeInstanceOf(Date);
      // The local integration row stays unchanged in every way except its
      // authenticated Telegram identity; existing receipt must not follow it.
      const replacementId = String(BigInt(account.telegramUserId!) + 1n);
      await second.telegramUserAccountIntegration.update({
        where: { id: accountId },
        data: { telegramUserId: replacementId },
      });
      await expect(
        db.$transaction((tx) => assertManualSyncLive(tx, claim!)),
      ).rejects.toBeInstanceOf(ManualSyncAccessRevoked);
      await db.$transaction((tx) =>
        checkpointManualSyncTarget(tx, claim!, {
          status: 'FAILED',
          result: { code: 'ACCOUNT_IDENTITY_CHANGED' },
        }),
      );
      await expect(
        admitManualSync(second as never, scope, input),
      ).resolves.toBe(op);
      const fresh = await admitManualSync(db as never, scope, {
        ...input,
        clientCommandId: randomUUID(),
      });
      expect(
        await db.telegramManualSyncOperation.findUnique({
          where: { id: fresh },
        }),
      ).toMatchObject({ requestedAccountTelegramUserId: replacementId });
      await cancelManualSync(db as never, scope, fresh);
      // A connected ledger row without canonical identity is not evidence.
      await second.telegramUserAccountIntegration.update({
        where: { id: accountId },
        data: { telegramUserId: null },
      });
      await expect(
        admitManualSync(db as never, scope, {
          ...input,
          clientCommandId: randomUUID(),
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('retries on a persisted wake and terminalizes an exhausted expired claim without a new remote attempt', async () => {
      await admitManualSync(db as never, scope, channelInput(channelIds[0]));
      const first = await claimManualSyncTarget(db);
      await expect(
        db.$transaction((tx) =>
          checkpointManualSyncTarget(tx, first!, {
            status: 'FAILED',
            result: { reason: 'x'.repeat(5000) },
          }),
        ),
      ).rejects.toThrow('result is too large');
      expect(
        await db.telegramManualSyncTarget.findUnique({
          where: { id: first!.id },
        }),
      ).toMatchObject({ status: 'RUNNING', claimToken: first!.claimToken });
      await db.$transaction((tx) =>
        checkpointManualSyncTarget(tx, first!, {
          status: 'PENDING',
          retryAfterMs: 24 * 60 * 60_000,
        }),
      );
      const due = await nextManualSyncDue(second);
      expect(due!.dueAt.getTime()).toBeGreaterThan(Date.now() + 23 * 60 * 60_000);
      expect(await claimManualSyncTarget(second)).toBeNull();
      await db.telegramManualSyncTarget.update({
        where: { id: first!.id },
        data: {
          dueAt: new Date(Date.now() - 1000),
          attempts: MANUAL_SYNC_MAX_ATTEMPTS - 1,
        },
      });
      const final = await claimManualSyncTarget(second);
      expect(final).toMatchObject({ attempts: MANUAL_SYNC_MAX_ATTEMPTS });
      await db.telegramManualSyncTarget.update({
        where: { id: final!.id },
        data: { dueAt: new Date(Date.now() - 1000) },
      });
      expect(await claimManualSyncTarget(db)).toBeNull();
      expect(
        await db.telegramManualSyncTarget.findUnique({
          where: { id: final!.id },
        }),
      ).toMatchObject({
        status: 'FAILED',
        dueAt: null,
        claimToken: null,
        attempts: MANUAL_SYNC_MAX_ATTEMPTS,
        result: { code: 'RETRY_EXHAUSTED' },
      });
      expect(await nextManualSyncDue(db)).toBeNull();
    });

    it('persists max cooldown across targets, refunds a blocked final attempt, and rejects stale cooldown writes', async () => {
      const op = await admitManualSync(db as never, scope, workspaceInput());
      const first = await claimManualSyncTarget(db);
      const initial = await db.telegramUserAccountIntegration.findUniqueOrThrow(
        {
          where: { id: accountId },
          select: {
            telegramUserId: true,
            updatedAt: true,
            manualSyncRetryAfter: true,
          },
        },
      );
      const foreignIdentity =
        await db.telegramUserAccountIntegration.findUniqueOrThrow({
          where: { id: foreignAccountId },
          select: { telegramUserId: true },
        });
      await expect(
        db.$transaction((tx) =>
          recordManualSyncAccountCooldown(
            tx,
            first!,
            foreignAccountId,
            foreignIdentity.telegramUserId!,
            60_000,
          ),
        ),
      ).rejects.toBeInstanceOf(ManualSyncAccessRevoked);
      const cooldown = await db.$transaction(async (tx) => {
        const persisted = await recordManualSyncAccountCooldown(
          tx,
          first!,
          accountId,
          initial.telegramUserId!,
          2 * 60 * 60_000,
        );
        await checkpointManualSyncTarget(tx, first!, {
          status: 'PENDING',
          retryAfterMs: 2 * 60 * 60_000,
        });
        return persisted;
      });
      expect(
        await second.telegramUserAccountIntegration.findUnique({
          where: { id: accountId },
          select: { manualSyncRetryAfter: true, updatedAt: true },
        }),
      ).toEqual({
        manualSyncRetryAfter: cooldown,
        updatedAt: initial.updatedAt,
      });
      await expect(
        second.$transaction((tx) =>
          recordManualSyncAccountCooldown(
            tx,
            first!,
            accountId,
            initial.telegramUserId!,
            3 * 60 * 60_000,
          ),
        ),
      ).rejects.toBeInstanceOf(ManualSyncClaimLost);

      await db.telegramManualSyncTarget.updateMany({
        where: { operationId: op, id: { not: first!.id }, status: 'PENDING' },
        data: { attempts: MANUAL_SYNC_MAX_ATTEMPTS - 1 },
      });
      const sibling = await claimManualSyncTarget(second);
      expect(sibling).toMatchObject({
        operationId: op,
        attempts: MANUAL_SYNC_MAX_ATTEMPTS,
      });
      await expect(
        second.$transaction((tx) =>
          checkpointManualSyncTarget(tx, sibling!, {
            status: 'FAILED',
            refundAttempt: true,
          }),
        ),
      ).rejects.toThrow('only be refunded on defer');
      const retained = await second.$transaction(async (tx) => {
        const persisted = await recordManualSyncAccountCooldown(
          tx,
          sibling!,
          accountId,
          initial.telegramUserId!,
          60_000,
        );
        await checkpointManualSyncTarget(tx, sibling!, {
          status: 'PENDING',
          retryAfterMs: 2 * 60 * 60_000,
          refundAttempt: true,
        });
        return persisted;
      });
      expect(retained).toEqual(cooldown);
      expect(
        await db.telegramManualSyncTarget.findUnique({
          where: { id: sibling!.id },
        }),
      ).toMatchObject({
        status: 'PENDING',
        attempts: MANUAL_SYNC_MAX_ATTEMPTS - 1,
        claimToken: null,
      });
      expect(
        await db.telegramUserAccountIntegration.findUnique({
          where: { id: accountId },
          select: { manualSyncRetryAfter: true, updatedAt: true },
        }),
      ).toEqual({
        manualSyncRetryAfter: cooldown,
        updatedAt: initial.updatedAt,
      });
      expect(await claimManualSyncTarget(db)).toBeNull();
    });
  },
);
