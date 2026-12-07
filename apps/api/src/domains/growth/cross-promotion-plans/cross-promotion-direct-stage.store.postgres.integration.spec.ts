import { randomBytes, randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { TelegramImportDueWorker } from '../../telegram/telegram-channels/telegram-import-due-worker';
import { RollingDeploymentHandoff } from '../../../common/rolling-deployment-handoff';
import {
  advanceDirectStage,
  assertLiveDirectStage,
  claimDirectStage,
  DirectStageClaimLost,
  findNextDirectStageDueAt,
  type DirectStageClaim,
  type DirectStageOutcome,
} from './cross-promotion-direct-stage.store';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

integration('Direct VP stage store in PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;

  beforeAll(() => {
    const url = new URL(databaseUrl!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !['postgres:', 'postgresql:'].includes(url.protocol)
    ) {
      throw new Error('Direct VP stage tests require an isolated localhost DB');
    }
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
    second = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
  });

  beforeEach(async () => {
    const workspace = await db.workspace.create({
      data: { name: 'Isolated Direct VP stage workspace' },
      select: { id: true },
    });
    workspaceId = workspace.id;
  });

  afterEach(async () => {
    await db.workspace.deleteMany({ where: { id: workspaceId } });
  });

  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  const firstBookedAt = new Date('2031-02-12T10:00:00.123+01:00');
  const nextBookedAt = new Date('2031-02-12T12:00:00.124+03:00');

  function register(bookings: { bookedAt: Date; dueAt: Date }[]) {
    const actorUserId = randomUUID();
    const telegramChannelId = randomUUID();
    const placements = bookings.map((booking, ordinal) => ({
      ...booking,
      ordinal,
      publicationId: randomUUID(),
      telegramChannelId,
    }));
    return db.$transaction(async (tx) => {
      const plan = await tx.crossPromotionPlan.create({
        data: {
          workspaceId,
          createdByUserId: actorUserId,
          kind: 'DIRECT_MUTUAL',
          title: 'Synthetic Direct VP plan',
          publisherChannelIds: [telegramChannelId],
          targets: [],
          publicationPost: {},
          scheduledAt: firstBookedAt,
        },
        select: { id: true },
      });
      const operation = await tx.crossPromotionDirectOperation.create({
        data: {
          workspaceId,
          actorUserId,
          planId: plan.id,
          clientCommandId: randomUUID(),
          requestFingerprint: randomBytes(32).toString('hex'),
        },
        select: { id: true },
      });
      await tx.crossPromotionDirectStage.createMany({
        data: placements.map((placement) => ({
          ...placement,
          operationId: operation.id,
        })),
      });
      return { plan, operation, actorUserId, placements };
    });
  }

  function requireClaim(claim: DirectStageClaim | null | undefined) {
    if (!claim) throw new Error('Expected to claim a Direct VP stage');
    return claim;
  }

  function advance(
    client: PrismaClient,
    claim: DirectStageClaim,
    outcome: DirectStageOutcome,
  ) {
    return client.$transaction((tx) => advanceDirectStage(tx, claim, outcome));
  }

  it('claims the earliest eligible booking independently of next wake time and skips a held stage', async () => {
    const fixture = await register([
      { bookedAt: nextBookedAt, dueAt: new Date(0) },
      { bookedAt: firstBookedAt, dueAt: new Date(1) },
      { bookedAt: firstBookedAt, dueAt: new Date('2099-01-01T00:00:00Z') },
    ]);
    await expect(findNextDirectStageDueAt(second)).resolves.toMatchObject({
      dueAt: new Date(0), dbNow: expect.any(Date),
      });
    const urgent = requireClaim(
      await claimDirectStage(second, 'direct-urgency', 30_000),
    );
    expect(urgent).toMatchObject({
      ordinal: 1,
      bookedAt: firstBookedAt,
      publicationId: fixture.placements[1].publicationId,
      telegramChannelId: fixture.placements[1].telegramChannelId,
      operationId: fixture.operation.id,
      planId: fixture.plan.id,
      workspaceId,
      actorUserId: fixture.actorUserId,
      phase: 'DRAFT',
      attempts: 1,
    });
    await db.crossPromotionDirectStage.update({
      where: { id: urgent.id },
      data: { dueAt: new Date(1) },
    });
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "CrossPromotionDirectStage"
        WHERE "id" = ${urgent.id}::uuid FOR UPDATE
      `;
      await expect(
        claimDirectStage(second, 'direct-skip', 30_000),
      ).resolves.toMatchObject({
        ordinal: 0,
        bookedAt: nextBookedAt,
      });
    });
    await expect(
      claimDirectStage(second, 'direct-urgency', 30_000),
    ).resolves.toMatchObject({ id: urgent.id, ordinal: 1, attempts: 2 });
  });

  it('admits one lease and fences expired and superseded tokens even for the same worker', async () => {
    const fixture = await register([
      { bookedAt: firstBookedAt, dueAt: new Date(0) },
    ]);
    const contenders = await Promise.all([
      claimDirectStage(db, 'direct-worker', 30_000),
      claimDirectStage(second, 'direct-worker', 30_000),
    ]);
    const [claimed] = contenders.filter((claim) => claim !== null);
    expect(contenders.filter((claim) => claim === null)).toHaveLength(1);
    const original = requireClaim(claimed);
    await expect(findNextDirectStageDueAt(second)).resolves.toMatchObject({
      dueAt: original.dueAt, dbNow: expect.any(Date),
      });
    await db.crossPromotionDirectStage.update({
      where: { id: original.id },
      data: { dueAt: new Date(0) },
    });
    await expect(
      db.$transaction((tx) => assertLiveDirectStage(tx, original)),
    ).rejects.toBeInstanceOf(DirectStageClaimLost);

    const recovered = requireClaim(
      await claimDirectStage(second, 'direct-worker', 30_000),
    );
    expect(recovered).toMatchObject({ id: original.id, attempts: 2 });
    expect(recovered.owner).not.toBe(original.owner);
    await expect(
      db.$transaction(async (tx) => {
        await tx.crossPromotionPlan.update({
          where: { id: fixture.plan.id },
          data: { lastError: 'Stale worker update must roll back' },
        });
        await advanceDirectStage(tx, original, { phase: 'FAILED' });
      }),
    ).rejects.toBeInstanceOf(DirectStageClaimLost);
    await expect(
      db.crossPromotionPlan.findUnique({ where: { id: fixture.plan.id } }),
    ).resolves.toMatchObject({ lastError: null });
    await advance(second, recovered, { phase: 'FAILED', errorCode: 'GONE' });
    await expect(findNextDirectStageDueAt(db)).resolves.toBeNull();
  });

  it('rechecks the database clock after waiting for the stage row lock', async () => {
    await register([{ bookedAt: firstBookedAt, dueAt: new Date(0) }]);
    const claim = requireClaim(await claimDirectStage(db, 'direct-clock', 750));
    let markChecked!: (checkedAt: Date) => void;
    const checked = new Promise<Date>((resolve) => {
      markChecked = resolve;
    });
    const outcome = await db.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "CrossPromotionDirectStage"
        WHERE "id" = ${claim.id}::uuid FOR UPDATE
      `;
      const competing = second
        .$transaction(async (otherTx) => {
          const [clock] = await otherTx.$queryRaw<{ now: Date }[]>`
          SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now
        `;
          markChecked(clock.now);
          return assertLiveDirectStage(otherTx, claim);
        })
        .catch((error: unknown) => error);
      expect((await checked).getTime()).toBeLessThan(claim.dueAt.getTime());
      await tx.$queryRaw`
        SELECT 1 FROM pg_sleep(GREATEST(
          0, EXTRACT(EPOCH FROM (${claim.dueAt.toISOString()}::timestamptz - clock_timestamp()))
        ) + 0.025)
      `;
      return { competing };
    });
    await expect(outcome.competing).resolves.toBeInstanceOf(
      DirectStageClaimLost,
    );
  });

  it('retains the successful same-channel placement while its sibling retries and settles into explicit verification', async () => {
    const fixture = await register([
      { bookedAt: firstBookedAt, dueAt: new Date(0) },
      { bookedAt: nextBookedAt, dueAt: new Date(0) },
    ]);
    const earlyPost = randomUUID();
    const earlyDraft = requireClaim(
      await claimDirectStage(db, 'draft', 30_000),
    );
    expect(earlyDraft.ordinal).toBe(0);
    await advance(db, earlyDraft, {
      phase: 'SCHEDULE',
      managedPostId: earlyPost,
    });
    const earlySchedule = requireClaim(
      await claimDirectStage(second, 'schedule', 30_000),
    );
    expect(earlySchedule).toMatchObject({
      id: earlyDraft.id,
      phase: 'SCHEDULE',
      attempts: 1,
      managedPostId: earlyPost,
    });
    await advance(second, earlySchedule, { phase: 'SCHEDULED' });

    const lateDraft = requireClaim(await claimDirectStage(db, 'draft', 30_000));
    expect(lateDraft.ordinal).toBe(1);
    await advance(db, lateDraft, { phase: 'DRAFT', delayMs: 60_000 });
    await expect(
      claimDirectStage(second, 'too-soon', 30_000),
    ).resolves.toBeNull();
    await db.crossPromotionDirectStage.update({
      where: { id: lateDraft.id },
      data: { dueAt: new Date(0) },
    });
    const retriedDraft = requireClaim(
      await claimDirectStage(second, 'draft', 30_000),
    );
    expect(retriedDraft).toMatchObject({ id: lateDraft.id, attempts: 2 });
    const latePost = randomUUID();
    await advance(second, retriedDraft, {
      phase: 'SCHEDULE',
      managedPostId: latePost,
    });
    const lateSchedule = requireClaim(
      await claimDirectStage(db, 'schedule', 30_000),
    );
    expect(lateSchedule).toMatchObject({
      id: lateDraft.id,
      phase: 'SCHEDULE',
      attempts: 1,
      managedPostId: latePost,
    });
    await advance(db, lateSchedule, {
      phase: 'VERIFY',
      errorCode: 'TELEGRAM_RESULT_UNKNOWN',
    });
    await expect(
      db.crossPromotionDirectStage.findMany({
        where: { operationId: fixture.operation.id },
        orderBy: { ordinal: 'asc' },
      }),
    ).resolves.toMatchObject([
      { phase: 'SCHEDULED', bookedAt: firstBookedAt, owner: null, dueAt: null },
      { phase: 'VERIFY', bookedAt: nextBookedAt, owner: null, dueAt: null },
    ]);
    await expect(findNextDirectStageDueAt(second)).resolves.toBeNull();
  });
  it('finds a committed admission from the retiring process after the successor drained its initial scan', async () => {
    let scanned!: () => void;
    const initial = new Promise<void>((resolve) => {
      scanned = resolve;
    });
    let handoffScanned!: () => void;
    const secondScan = new Promise<void>((resolve) => {
      handoffScanned = resolve;
    });
    let found!: (claim: DirectStageClaim) => void;
    const processed = new Promise<DirectStageClaim>((resolve) => {
      found = resolve;
    });
    let scans = 0;
    const worker = new TelegramImportDueWorker(
      async () => {
        const claim = await claimDirectStage(second, 'successor', 30_000);
        if (!claim) return false;
        await advance(second, claim, {
          phase: 'FAILED',
          errorCode: 'SYNTHETIC_ROLLING_TEST',
        });
        found(claim);
        return true;
      },
      async () => {
        const due = await findNextDirectStageDueAt(second);
        if (++scans === 1) scanned();
        if (scans === 2) handoffScanned();
        return due;
      },
      jest.fn(),
    );
    const handoff = new RollingDeploymentHandoff();
    try {
      worker.start();
      await initial;
      handoff.ready(500);
      await secondScan;
      const fixture = await register([
        { bookedAt: firstBookedAt, dueAt: new Date(0) },
      ]);
      const claim = await processed;
      expect(claim.operationId).toBe(fixture.operation.id);
      expect(claim.bookedAt).toEqual(firstBookedAt);
      expect(await findNextDirectStageDueAt(second)).toBe(null);
    } finally {
      worker.stop();
      handoff.onApplicationShutdown();
    }
  });
});
