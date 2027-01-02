import { PrismaService } from './prisma.service';

const database = process.env.PUBLICATION_TEST_DATABASE_URL;
if (database) {
  const target = new URL(database);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    !/_qa_|_test$/.test(target.pathname)
  )
    throw new Error(
      'Prisma shutdown tests require a disposable local database',
    );
}

(database ? describe : describe.skip)('Prisma shutdown', () => {
  const configured = process.env.DATABASE_URL;
  beforeAll(() => {
    process.env.DATABASE_URL = database;
  });
  afterAll(() => {
    if (configured === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = configured;
  });

  it('lets a running transaction finish before it disconnects', async () => {
    const prisma = new PrismaService();
    await prisma.onModuleInit();
    let started!: () => void;
    const running = new Promise<void>((resolve) => (started = resolve));
    let finish!: () => void;
    const held = new Promise<void>((resolve) => (finish = resolve));
    const transaction = prisma.$transaction(async (tx) => {
      await tx.workspace.count();
      started();
      await held;
      return tx.workspace.count();
    });
    const result = transaction.catch((error: Error) => error);
    await running;
    const closed = prisma.onModuleDestroy();
    setTimeout(finish, 50);
    await closed;
    expect(await result).toEqual(expect.any(Number));
  });

  it('does not wait for the timeout of a transaction that is just opening', async () => {
    // The connection is taken, the transaction is not running yet: a window of a few ms.
    const results = await Promise.all(
      Array.from({ length: 12 }, async (_, index) => {
        const prisma = new PrismaService();
        await prisma.onModuleInit();
        await prisma.workspace.count();
        const transaction = prisma.$transaction((tx) => tx.workspace.count(), {
          timeout: 8_000,
        });
        const result = transaction.catch((error: Error) => error);
        await new Promise((resolve) => setTimeout(resolve, index / 2));
        const startedAt = Date.now();
        await prisma.onModuleDestroy();
        return { result: await result, waited: Date.now() - startedAt };
      }),
    );
    for (const { result, waited } of results) {
      expect(result).toEqual(expect.any(Number));
      expect(waited).toBeLessThan(4_000);
    }
  }, 20_000);
});
