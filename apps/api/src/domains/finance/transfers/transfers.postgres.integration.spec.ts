import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { ConflictException } from '@nestjs/common';
import { TransfersService } from './transfers.service';

// Explicit opt-in: a disposable localhost PostgreSQL only.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Transfers with real PostgreSQL', () => {
  let admin: PrismaClient;
  let workspaceId: string;
  let accounts: Record<string, string>;
  let transferId: string;
  const marker = `ZZ-335-${new Date().toISOString().slice(0, 10)}-${randomUUID()}`;

  const barrier = (parties: number) => {
    let arrived = 0;
    let release!: () => void;
    const open = new Promise<void>((resolve) => (release = resolve));
    return async () => {
      if (++arrived >= parties) release();
      await open;
    };
  };
  // Both callers have read the row before either one writes.
  const service = (gate: () => Promise<void>) =>
    new TransfersService(
      admin as never,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
        resolveAssignedMemberId: (_u: string, id?: string | null) =>
          Promise.resolve({ workspaceId, assignedMemberId: id ?? null }),
      } as never,
      {
        requireOwnOrAny: gate,
        require: () => Promise.resolve({ workspaceId }),
        can: () => Promise.resolve(false),
      } as never,
      {} as never,
    );
  const row = () =>
    admin.transfer.findUniqueOrThrow({ where: { id: transferId } });
  const seedTransfer = () =>
    admin.transfer.create({
      data: {
        workspaceId,
        fromAccountId: accounts.pln,
        toAccountId: accounts.usd,
        fromAmount: 10,
        fromCurrency: 'PLN',
        toAmount: 3,
        toCurrency: 'USD',
        transferLossCurrency: 'USD',
        date: new Date('2026-12-20T10:00:00Z'),
      },
    });

  beforeAll(() => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
      throw new Error('Requires an explicitly configured localhost database');
    }
    admin = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString!, max: 3 }),
    });
  });
  beforeEach(async () => {
    workspaceId = (
      await admin.workspace.create({
        data: { name: marker, timezone: 'Europe/Warsaw' },
      })
    ).id;
    const mk = async (name: string, currency: string) =>
      (await admin.account.create({ data: { workspaceId, name, currency } }))
        .id;
    accounts = {
      pln: await mk('pln', 'PLN'),
      usd: await mk('usd', 'USD'),
      eur: await mk('eur', 'EUR'),
    };
    transferId = (await seedTransfer()).id;
  });
  afterEach(async () => {
    await admin.workspace.delete({ where: { id: workspaceId } });
  });
  afterAll(() => admin.$disconnect());

  it.each(['description', 'destination'])(
    'destination change racing another %s edit',
    async (edit) => {
      const gate = barrier(2);
      const other =
        edit === 'description'
          ? { description: 'note' }
          : { toAccountId: accounts.pln };
      const results = await Promise.allSettled([
        service(gate).update('u', transferId, {
          toAccountId: accounts.eur,
        }),
        service(gate).update('u', transferId, other),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(
        results.find((r) => r.status === 'rejected')?.reason,
      ).toBeInstanceOf(ConflictException);
      const after = await row();
      const otherCurrency = edit === 'description' ? 'USD' : 'PLN';
      const currency =
        after.toAccountId === accounts.eur ? 'EUR' : otherCurrency;
      expect(after.toCurrency).toBe(currency);
      expect(after.transferLossCurrency).toBe(currency);
    },
  );

  it('delete between read and PATCH gives 409 and does not resurrect the row', async () => {
    const gate = async () => {
      await admin.transfer.update({
        where: { id: transferId },
        data: { deletedAt: new Date() },
      });
    };
    await expect(
      service(gate).update('u', transferId, {
        toAccountId: accounts.eur,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    const after = await row();
    expect(after.deletedAt).not.toBeNull();
    expect(after.toCurrency).toBe('USD');
  });

  it('advances the version even with clock skew and rejects a stale text edit', async () => {
    const version = new Date(Date.now() + 60_000);
    await admin.transfer.update({
      where: { id: transferId },
      data: { updatedAt: version, transferLossAmount: 7 },
    });
    const gate = barrier(2);
    const results = await Promise.allSettled(
      ['first', 'second'].map((description) =>
        service(gate).update('u', transferId, { description }),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')?.reason).toBeInstanceOf(
      ConflictException,
    );
    const after = await row();
    expect(after.updatedAt.getTime()).toBeGreaterThan(version.getTime());
    expect(after.transferLossAmount?.toString()).toBe('7');
  });

  const winter = '2026-12-20';
  const spring = '2026-03-29';
  const autumn = '2026-10-25';
  const upper = '2026-12-20T13:00:00+02:00';
  it.each([
    ['at bound', '2026-12-20T11:00:00Z', undefined, upper, true],
    ['past bound', '2026-12-20T11:00:00.001Z', undefined, upper, false],
    ['00:30 Warsaw', '2026-12-19T23:30:00Z', winter, winter, true],
    ['previous day', '2026-12-19T23:30:00Z', '2026-12-19', '2026-12-19', false],
    ['last instant', '2026-12-20T22:59:59.999Z', winter, winter, true],
    ['next midnight', '2026-12-20T23:00:00Z', winter, winter, false],
    ['new year', '2026-12-31T23:30:00Z', '2027-01-01', '2027-01-01', true],
    ['23h day', '2026-03-29T21:59:59Z', spring, spring, true],
    ['spring midnight', '2026-03-29T22:00:00Z', spring, spring, false],
    ['25h day', '2026-10-25T22:30:00Z', autumn, autumn, true],
  ])('calendar filter: %s', async (_l, instant, from, to, expected) => {
    await admin.transfer.update({
      where: { id: transferId },
      data: { date: new Date(instant) },
    });
    const page = await service(() => Promise.resolve()).findAll('u', {
      dateFrom: from,
      dateTo: to,
    });
    expect(page.items.some((i: { id: string }) => i.id === transferId)).toBe(
      expected,
    );
  });

  describe('create idempotency key', () => {
    const body = (extra: object = {}) => ({
      fromAccountId: accounts.pln,
      toAccountId: accounts.usd,
      fromAmount: 40,
      toAmount: 10,
      date: '2026-12-21T10:00:00Z',
      description: marker,
      ...extra,
    });
    const count = () =>
      admin.transfer.count({ where: { workspaceId, description: marker } });
    let userId: string;
    beforeEach(async () => {
      userId = (
        await admin.user.create({
          data: {
            email: `${randomUUID()}@example.test`,
            passwordHash: 'x',
            name: marker,
          },
        })
      ).id;
    });
    afterEach(async () => {
      await admin.user.delete({ where: { id: userId } });
    });
    const create = (dto: ReturnType<typeof body>) =>
      service(() => Promise.resolve()).create(userId, dto);

    it('concurrent retries with one key create a single transfer', async () => {
      const dto = body({ idempotencyKey: `key-${randomUUID()}` });
      const results = await Promise.all([create(dto), create(dto), create(dto)]);
      expect(new Set(results.map((r) => r.id)).size).toBe(1);
      expect(await count()).toBe(1);
    });

    it('sequential retry returns the original transfer', async () => {
      const dto = body({ idempotencyKey: `key-${randomUUID()}` });
      const first = await create(dto);
      expect((await create(dto)).id).toBe(first.id);
      expect(await count()).toBe(1);
    });

    it('retry after the transfer was edited still returns it, other bodies stay 409', async () => {
      const idempotencyKey = `key-${randomUUID()}`;
      const first = await create(body({ idempotencyKey }));
      await admin.transfer.update({
        where: { id: first.id },
        data: { fromAmount: 55, toAmount: 14 },
      });
      expect((await create(body({ idempotencyKey }))).id).toBe(first.id);
      await expect(
        create(body({ idempotencyKey, fromAmount: 55, toAmount: 14 })),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(await count()).toBe(1);
    });

    it('a used key with a different body is 409 even if its account is gone', async () => {
      const idempotencyKey = `key-${randomUUID()}`;
      await create(body({ idempotencyKey }));
      await expect(
        create(body({ idempotencyKey, fromAccountId: 'missing' })),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('identical transfers with different keys are both created', async () => {
      await create(body({ idempotencyKey: `key-${randomUUID()}` }));
      await create(body({ idempotencyKey: `key-${randomUUID()}` }));
      await create(body());
      await create(body());
      expect(await count()).toBe(4);
    });

    it('same key with another body gives 409 and creates nothing', async () => {
      const idempotencyKey = `key-${randomUUID()}`;
      await create(body({ idempotencyKey }));
      await expect(
        create(body({ idempotencyKey, fromAmount: 80 })),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(await count()).toBe(1);
    });
  });
});
