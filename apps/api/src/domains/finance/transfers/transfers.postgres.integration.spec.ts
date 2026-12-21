import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { ConflictException } from '@nestjs/common';
import { TransfersService } from './transfers.service';

// Explicit opt-in: a disposable localhost PostgreSQL only.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Transfers with real PostgreSQL', () => {
  let clients: PrismaClient[];
  let admin: PrismaClient;
  let workspaceId: string;
  let accounts: Record<string, string>;
  let transferId: string;
  const marker = `ZZ-335-${randomUUID()}`;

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
  const service = (client: PrismaClient, gate: () => Promise<void>) =>
    new TransfersService(
      client as never,
      { resolveWorkspaceIdForUser: async () => workspaceId } as never,
      {
        requireOwnOrAny: gate,
        require: async () => ({ workspaceId }),
        can: async () => false,
      } as never,
      {} as never,
    );
  const row = () =>
    admin.transfer.findUniqueOrThrow({ where: { id: transferId } });
  const seedTransfer = (date = new Date('2026-12-20T10:00:00Z')) =>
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
        date,
      },
    });

  beforeAll(async () => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
      throw new Error('Requires an explicitly configured localhost database');
    }
    clients = [0, 1, 2].map(
      () =>
        new PrismaClient({
          adapter: new PrismaPg({
            connectionString: connectionString!,
            max: 3,
          }),
        }),
    );
    admin = clients[2];
    await Promise.all(clients.map((c) => c.$connect()));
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
  afterAll(async () => {
    await Promise.all(clients.map((c) => c.$disconnect()));
  });

  it('destination change racing a description edit: one 409, account and currency stay consistent', async () => {
    const gate = barrier(2);
    const results = await Promise.allSettled([
      service(clients[0], gate).update('u', transferId, {
        toAccountId: accounts.eur,
      } as never),
      service(clients[1], gate).update('u', transferId, {
        description: 'note',
      } as never),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(
      (r) => r.status === 'rejected',
    ) as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(ConflictException);
    const after = await row();
    const currency = after.toAccountId === accounts.eur ? 'EUR' : 'USD';
    expect(after.toCurrency).toBe(currency);
    expect(after.transferLossCurrency).toBe(currency);
  });

  it('two destination changes in parallel: exactly one wins with its own currency', async () => {
    const gate = barrier(2);
    const results = await Promise.allSettled([
      service(clients[0], gate).update('u', transferId, {
        toAccountId: accounts.eur,
      } as never),
      service(clients[1], gate).update('u', transferId, {
        toAccountId: accounts.pln,
      } as never),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const after = await row();
    expect(after.toCurrency).toBe(
      after.toAccountId === accounts.eur ? 'EUR' : 'PLN',
    );
  });

  it('delete between read and PATCH gives 409 and does not resurrect the row', async () => {
    const gate = async () => {
      await admin.transfer.update({
        where: { id: transferId },
        data: { deletedAt: new Date() },
      });
    };
    await expect(
      service(clients[0], gate).update('u', transferId, {
        toAccountId: accounts.eur,
      } as never),
    ).rejects.toBeInstanceOf(ConflictException);
    const after = await row();
    expect(after.deletedAt).not.toBeNull();
    expect(after.toCurrency).toBe('USD');
  });

  it.each([
    // [label, transfer instant, dateFrom, dateTo, expected in range]
    [
      '00:30 Warsaw winter is in its own day',
      '2026-12-19T23:30:00Z',
      '2026-12-20',
      '2026-12-20',
      true,
    ],
    [
      '00:30 Warsaw is not in the previous day',
      '2026-12-19T23:30:00Z',
      '2026-12-19',
      '2026-12-19',
      false,
    ],
    [
      'last instant of the day is included',
      '2026-12-20T22:59:59.999Z',
      '2026-12-20',
      '2026-12-20',
      true,
    ],
    [
      'next local midnight is excluded',
      '2026-12-20T23:00:00Z',
      '2026-12-20',
      '2026-12-20',
      false,
    ],
    [
      'month rollover Dec 31 -> Jan 1',
      '2026-12-31T23:30:00Z',
      '2027-01-01',
      '2027-01-01',
      true,
    ],
    [
      'DST spring day is 23h',
      '2026-03-29T21:59:59Z',
      '2026-03-29',
      '2026-03-29',
      true,
    ],
    [
      'DST spring next day excluded',
      '2026-03-29T22:00:00Z',
      '2026-03-29',
      '2026-03-29',
      false,
    ],
    [
      'DST autumn day is 25h',
      '2026-10-25T22:30:00Z',
      '2026-10-25',
      '2026-10-25',
      true,
    ],
  ])('calendar filter: %s', async (_l, instant, from, to, expected) => {
    await admin.transfer.deleteMany({ where: { workspaceId } });
    const t = await seedTransfer(new Date(instant));
    const page = await service(clients[0], async () => undefined).findAll('u', {
      dateFrom: from,
      dateTo: to,
    } as never);
    expect(page.items.some((i: { id: string }) => i.id === t.id)).toBe(
      expected,
    );
  });
});
