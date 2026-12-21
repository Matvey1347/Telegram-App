import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { AccountsService } from './accounts.service';

// Explicit opt-in: a disposable localhost PostgreSQL only.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration(
  'Account balances snapshot vs concurrent transfers (PostgreSQL)',
  () => {
    const marker = `ZZ-340-${randomUUID()}`;
    const client = () =>
      new PrismaClient({
        adapter: new PrismaPg({ connectionString: connectionString!, max: 4 }),
      });
    let reader: PrismaClient;
    let writer: PrismaClient;
    let workspaceId: string;

    beforeAll(async () => {
      if (
        !['localhost', '127.0.0.1', '[::1]'].includes(
          new URL(connectionString!).hostname,
        )
      ) {
        throw new Error('Requires an explicitly configured localhost database');
      }
      [reader, writer] = [client(), client()];
      workspaceId = (await writer.workspace.create({ data: { name: marker } }))
        .id;
    });
    afterAll(async () => {
      await writer.transfer.deleteMany({ where: { workspaceId } });
      await writer.account.deleteMany({ where: { workspaceId } });
      await writer.workspace.delete({ where: { id: workspaceId } });
      await Promise.all([reader.$disconnect(), writer.$disconnect()]);
    });

    it('keeps the total of two accounts constant while transfers commit between reads', async () => {
      const [a, b] = await Promise.all(
        ['a', 'b'].map((n) =>
          writer.account.create({
            data: {
              workspaceId,
              name: `${marker}-${n}`,
              currency: 'USD',
              initialBalance: 100,
            },
          }),
        ),
      );
      const service = new AccountsService(
        reader as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      let stop = false;
      const mover = (async () => {
        while (!stop) {
          await writer.transfer.create({
            data: {
              workspaceId,
              fromAccountId: a.id,
              toAccountId: b.id,
              fromAmount: 7,
              fromCurrency: 'USD',
              toAmount: 7,
              toCurrency: 'USD',
              date: new Date(),
            },
          });
        }
      })();
      try {
        for (let i = 0; i < 150; i++) {
          const ledger = await (service as any).readLedger(workspaceId, [
            a.id,
            b.id,
          ]);
          const sum = ledger(a).balance + ledger(b).balance;
          expect(sum).toBe(200);
        }
      } finally {
        stop = true;
        await mover;
      }
    });
  },
);
