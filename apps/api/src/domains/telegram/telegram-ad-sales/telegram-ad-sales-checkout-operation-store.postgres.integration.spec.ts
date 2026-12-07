import { randomBytes, randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  advanceCheckoutStage,
  assertLiveCheckoutStage,
  CheckoutStageClaimLost,
  claimCheckoutScheduledConfirmation,
  claimCheckoutStage,
  findCheckoutOperationForCommand,
  findNextCheckoutStageDueAt,
  persistCheckoutOperation,
  type CheckoutStageClaim,
} from './telegram-ad-sales-checkout-operation-store';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

integration('Advertising checkout operation store in PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;
  let actorUserId: string;

  beforeAll(() => {
    const url = new URL(databaseUrl!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !['postgres:', 'postgresql:'].includes(url.protocol)
    ) {
      throw new Error('Checkout stage tests require a local scratch DB');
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
      data: { name: 'Isolated advertising checkout operation workspace' },
      select: { id: true },
    });
    workspaceId = workspace.id;
    actorUserId = randomUUID();
  });

  afterEach(async () => {
    if (workspaceId) {
      await db.workspace.delete({ where: { id: workspaceId } });
    }
  });

  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  function operation(telegramAdSaleId: string = randomUUID()) {
    return {
      workspaceId,
      actorUserId,
      clientCommandId: randomUUID(),
      requestFingerprint: randomBytes(32).toString('hex'),
      telegramAdSaleId,
      financeSkipped: false,
      stages: [
        {
          ordinal: 0,
          telegramAdSalePlacementId: randomUUID(),
          telegramChannelId: randomUUID(),
          bookedAt: new Date('2030-10-12T12:06:07.123+02:00'),
          draft: { text: randomUUID() },
        },
      ],
    };
  }

  const commandScope = ({
    workspaceId,
    actorUserId,
    clientCommandId,
  }: ReturnType<typeof operation>) => ({
    workspaceId,
    actorUserId,
    clientCommandId,
  });

  function persist(input: ReturnType<typeof operation>) {
    return db.$transaction((tx) => persistCheckoutOperation(tx, input), {
      isolationLevel: 'Serializable',
    });
  }

  function requireClaim(
    claim: CheckoutStageClaim | null | undefined,
  ): CheckoutStageClaim {
    if (!claim) throw new Error('Expected to claim a checkout stage');
    return claim;
  }

  it('creates command and ordered stages atomically and scopes replay to the actor', async () => {
    const input = operation();
    const first = input.stages[0];
    input.stages.push({
      ...first,
      telegramAdSalePlacementId: randomUUID(),
      bookedAt: new Date(first.bookedAt.getTime() - 1),
    });

    await expect(persist(input)).rejects.toMatchObject({ code: 'P2002' });
    const scope = commandScope(input);
    await expect(
      findCheckoutOperationForCommand(second, scope),
    ).resolves.toBeNull();

    input.stages[1].ordinal = 99;
    const receipt = await persist(input);
    const stages = await db.telegramAdSaleCheckoutStage.findMany({
      where: { operationId: receipt.id },
      orderBy: { ordinal: 'asc' },
    });
    expect(stages.map(({ ordinal, bookedAt }) => [ordinal, bookedAt])).toEqual(
      input.stages.map(({ ordinal, bookedAt }) => [ordinal, bookedAt]),
    );
    const stored = await findCheckoutOperationForCommand(second, scope);
    expect(stored).toMatchObject({
      id: receipt.id,
      telegramAdSaleId: input.telegramAdSaleId,
      requestFingerprint: input.requestFingerprint,
      financeSkipped: false,
    });
    expect(stages.map(({ dueAt }) => dueAt)).toEqual([
      stored?.createdAt,
      stored?.createdAt,
    ]);
    await expect(
      findCheckoutOperationForCommand(second, {
        ...scope,
        actorUserId: randomUUID(),
      }),
    ).resolves.toBeNull();
    await expect(
      findCheckoutOperationForCommand(second, {
        ...scope,
        workspaceId: randomUUID(),
      }),
    ).resolves.toBeNull();
    await expect(
      persist({ ...input, clientCommandId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'P2002' });
    const firstDue = requireClaim(
      await claimCheckoutStage(second, 'stage-priority', 30_000),
    );
    expect(firstDue.ordinal).toBe(99);
  });

  it('admits only one of two clients and fences the old token even for the same worker', async () => {
    const input = operation();
    await persist(input);
    const claims = await Promise.all([
      claimCheckoutStage(db, 'same-worker', 30_000),
      claimCheckoutStage(second, 'same-worker', 30_000),
    ]);
    const [claimed] = claims.filter((claim) => claim !== null);
    expect(claims.filter((claim) => claim === null)).toHaveLength(1);
    const original = requireClaim(claimed);
    expect(await findNextCheckoutStageDueAt(second)).toMatchObject({ dueAt: original.dueAt, dbNow: expect.any(Date) });
    await db.telegramAdSaleCheckoutStage.update({
      where: { id: original.id },
      data: { dueAt: new Date(0) },
    });
    await expect(
      db.$transaction((tx) => assertLiveCheckoutStage(tx, original)),
    ).rejects.toBeInstanceOf(CheckoutStageClaimLost);

    const recovery = requireClaim(
      await claimCheckoutStage(second, 'same-worker', 30_000),
    );
    expect(recovery).toMatchObject({
      id: original.id,
      attempts: 2,
      draft: input.stages[0].draft,
      telegramAdSaleId: input.telegramAdSaleId,
    });
    expect(recovery.owner).not.toBe(original.owner);
    await expect(
      db.$transaction((tx) =>
        advanceCheckoutStage(tx, original, { phase: 'FAILED' }),
      ),
    ).rejects.toBeInstanceOf(CheckoutStageClaimLost);

    const managedPostId = randomUUID();
    await second.$transaction((tx) =>
      advanceCheckoutStage(tx, recovery, { phase: 'SCHEDULE', managedPostId }),
    );
    const scheduling = requireClaim(
      await claimCheckoutStage(db, 'scheduler', 30_000),
    );
    expect(scheduling).toMatchObject({
      phase: 'SCHEDULE',
      managedPostId,
      draft: null,
      attempts: 1,
    });
    await db.$transaction((tx) =>
      advanceCheckoutStage(tx, scheduling, {
        phase: 'VERIFY',
        errorCode: 'TELEGRAM_RESULT_UNKNOWN',
      }),
    );
    await expect(findNextCheckoutStageDueAt(second)).resolves.toBeNull();
    await expect(
      claimCheckoutStage(second, 'other-worker', 30_000),
    ).resolves.toBeNull();
    await expect(
      db.telegramAdSaleCheckoutStage.findUnique({
        where: { id: original.id },
      }),
    ).resolves.toMatchObject({
      phase: 'VERIFY',
      owner: null,
      dueAt: null,
      managedPostId,
      draft: null,
      errorCode: 'TELEGRAM_RESULT_UNKNOWN',
    });
  });

  it('claims the earlier booking even when its command became due later', async () => {
    const laterDeadline = operation();
    const earlierDeadline = operation();
    earlierDeadline.stages[0].bookedAt = new Date(
      laterDeadline.stages[0].bookedAt.getTime() - 60_000,
    );
    const first = await persist(laterDeadline);
    await db.telegramAdSaleCheckoutStage.updateMany({
      where: { operationId: first.id },
      data: { dueAt: new Date(0) },
    });
    const urgent = await persist(earlierDeadline);

    await expect(findNextCheckoutStageDueAt(second)).resolves.toMatchObject({
      dueAt: new Date(0), dbNow: expect.any(Date),
      });
    await expect(
      claimCheckoutStage(second, 'deadline-priority', 30_000),
    ).resolves.toMatchObject({
      operationId: urgent.id,
      bookedAt: earlierDeadline.stages[0].bookedAt,
    });
  });

  it('claims one confirmation across two clients only after every placement is scheduled', async () => {
    const input = operation();
    input.stages.push({
      ...input.stages[0],
      ordinal: 1,
      telegramAdSalePlacementId: randomUUID(),
    });
    const { id } = await persist(input);
    const scope = { id, workspaceId };
    await expect(claimCheckoutScheduledConfirmation(db, scope)).resolves.toBe(
      false,
    );

    for (const scheduledCount of [1, 2]) {
      const draft = requireClaim(await claimCheckoutStage(db, 'draft', 30_000));
      await db.$transaction((tx) =>
        advanceCheckoutStage(tx, draft, {
          phase: 'SCHEDULE',
          managedPostId: randomUUID(),
        }),
      );
      await db.telegramAdSaleCheckoutStage.update({
        where: { id: draft.id },
        data: { dueAt: new Date(0) },
      });
      const schedule = requireClaim(
        await claimCheckoutStage(second, 'schedule', 30_000),
      );
      expect(schedule.id).toBe(draft.id);
      await second.$transaction((tx) =>
        advanceCheckoutStage(tx, schedule, { phase: 'SCHEDULED' }),
      );
      if (scheduledCount === 1) {
        await expect(
          claimCheckoutScheduledConfirmation(db, scope),
        ).resolves.toBe(false);
      }
    }

    await expect(
      claimCheckoutScheduledConfirmation(db, { id, workspaceId: randomUUID() }),
    ).resolves.toBe(false);
    const result = await Promise.all([
      claimCheckoutScheduledConfirmation(db, scope),
      claimCheckoutScheduledConfirmation(second, scope),
    ]);
    expect(result.sort()).toEqual([false, true]);
    await expect(
      claimCheckoutScheduledConfirmation(second, scope),
    ).resolves.toBe(false);
  });

  it('retains the original command and placement after cancellation and sale deletion', async () => {
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName: 'Isolated operation store buyer',
        settlementCurrency: 'USD',
        status: 'RESERVED',
      },
      select: { id: true },
    });
    const input = operation(sale.id);
    const receipt = await persist(input);
    await db.telegramAdSale.update({
      where: { id: sale.id },
      data: { status: 'CANCELLED' },
    });
    await expect(
      findCheckoutOperationForCommand(second, commandScope(input)),
    ).resolves.toMatchObject({ ...receipt, telegramAdSaleId: sale.id });
    await db.telegramAdSale.delete({ where: { id: sale.id } });
    await expect(
      findCheckoutOperationForCommand(second, commandScope(input)),
    ).resolves.toMatchObject({ ...receipt, telegramAdSaleId: sale.id });

    const claim = requireClaim(await claimCheckoutStage(db, 'worker', 30_000));
    expect(claim).toMatchObject({
      telegramAdSaleId: sale.id,
      telegramAdSalePlacementId: input.stages[0].telegramAdSalePlacementId,
      telegramChannelId: input.stages[0].telegramChannelId,
      bookedAt: input.stages[0].bookedAt,
    });
    await db.$transaction((tx) =>
      advanceCheckoutStage(tx, claim, {
        phase: 'FAILED',
        errorCode: 'TARGET_GONE',
      }),
    );
    await expect(
      db.telegramAdSaleCheckoutStage.findUnique({ where: { id: claim.id } }),
    ).resolves.toMatchObject({ phase: 'FAILED', draft: null, owner: null });
    await expect(persist(input)).rejects.toMatchObject({ code: 'P2002' });
  });
});
