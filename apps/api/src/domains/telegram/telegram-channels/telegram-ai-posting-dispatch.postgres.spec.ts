import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import { AiModelRegistry } from '../../operations/ai/ai-model-registry';
import { AiProvider } from '../../operations/ai/ai-provider';
import { dispatchOrdinaryAutopilotRequest, lockOrdinaryAutopilotLease } from './telegram-ai-posting-dispatch';
import { TelegramAiPostingRunStopped } from './telegram-ai-posting-progress';

const databaseUrl = process.env.AI_POSTING_TEST_DATABASE_URL ?? '';
const useLocalDatabase = /^postgres(?:ql)?:\/\/[^/]*@127\.0\.0\.1:\d+\/codex_ai_posting_test$/.test(databaseUrl);

(useLocalDatabase ? describe : describe.skip)('ordinary Autopilot dispatch with PostgreSQL', () => {
  let prisma: PrismaClient;
  let workspaceId: string;
  let channelId: string;

  beforeAll(async () => {
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
    const workspace = await prisma.workspace.create({ data: { name: 'Dispatch regression' } });
    workspaceId = workspace.id;
    const channel = await prisma.telegramChannel.create({ data: { workspaceId, title: 'Technique' } });
    channelId = channel.id;
    await prisma.telegramAiPostingSettings.create({
      data: {
        workspaceId, telegramChannelId: channelId,
        configuration: { autopilotStockOnly: false }, autopilotEnabled: true,
        autopilotLeaseOwner: 'worker-a', autopilotLeaseExpiresAt: new Date(Date.now() + 60_000),
      },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    if (workspaceId) await prisma.workspace.delete({ where: { id: workspaceId } });
    await prisma.$disconnect();
  });

  const setStockOnly = (autopilotStockOnly: boolean) => prisma.telegramAiPostingSettings.update({
    where: { telegramChannelId: channelId }, data: { configuration: { autopilotStockOnly } },
  });

  it.each(['text', 'text after counting', 'image', 'search'])(
    'blocks provider dispatch for %s even if the earlier settings read allowed generation',
    async (kind) => {
      await setStockOnly(false);
      const prior = await prisma.telegramAiPostingSettings.findUniqueOrThrow({ where: { telegramChannelId: channelId } });
      expect(prior.configuration).toEqual({ autopilotStockOnly: false });
      const registry = new AiModelRegistry();
      const provider = new AiProvider({ key: () => 'fixture' } as never, registry);
      const category = kind === 'image' ? 'TELEGRAM_POSTING_IMAGE'
        : kind === 'search' ? 'TELEGRAM_POSTING_REVIEW' : 'TELEGRAM_POSTING_TEXT';
      const switchAfterCounting = kind === 'text after counting';
      const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        if (switchAfterCounting) await setStockOnly(true);
        return new Response('{"input_tokens":42}');
      });
      try {
        await expect(provider.execute(
          'Post topic', registry.category(category), undefined, undefined, undefined, false,
          kind === 'search' ? {} : undefined, undefined,
          async (send) => {
            if (!switchAfterCounting) await setStockOnly(true);
            try {
              return await dispatchOrdinaryAutopilotRequest(prisma as never, workspaceId, channelId, 'worker-a', send);
            } catch (error) {
              if (error instanceof TelegramAiPostingRunStopped) return null;
              throw error;
            }
          },
        )).resolves.toMatchObject({
          generationStarted: false,
          errorCategory: 'PROVIDER_NOT_DISPATCHED',
        });
        expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(switchAfterCounting
          ? ['https://api.openai.com/v1/responses/input_tokens'] : []);
      } finally {
        fetchMock.mockRestore();
      }
    },
  );

  it('refuses a delayed worker after another worker takes the expired lease', async () => {
    await setStockOnly(false);
    const lease = (autopilotLeaseOwner: string, ttl: number) => prisma.telegramAiPostingSettings.update({
      where: { telegramChannelId: channelId },
      data: { autopilotLeaseOwner, autopilotLeaseExpiresAt: new Date(Date.now() + ttl) },
    });
    const admit = (owner: string) => prisma.$transaction((tx) =>
      lockOrdinaryAutopilotLease(tx, workspaceId, channelId, owner));
    const sent: string[] = [];
    const send = (owner: string) => dispatchOrdinaryAutopilotRequest(
      prisma as never, workspaceId, channelId, owner, async () => { sent.push(owner); },
    );
    try {
      await admit('worker-a');
      await lease('worker-a', -1);
      // The takeover holds the row while the delayed worker reaches its paid dispatch.
      let commitTakeover!: () => void;
      let markTaken!: () => void;
      const taken = new Promise<void>((resolve) => { markTaken = resolve; });
      const commit = new Promise<void>((resolve) => { commitTakeover = resolve; });
      const takeover = prisma.$transaction(async (tx) => {
        const claim = await tx.telegramAiPostingSettings.updateMany({
          where: { telegramChannelId: channelId, autopilotLeaseExpiresAt: { lte: new Date() } },
          data: { autopilotLeaseOwner: 'worker-b', autopilotLeaseExpiresAt: new Date(Date.now() + 60_000) },
        });
        expect(claim.count).toBe(1);
        markTaken();
        await commit;
      });
      await taken;
      const delayed = Promise.allSettled([send('worker-a'), admit('worker-a')]);
      await new Promise((resolve) => setTimeout(resolve, 50));
      commitTakeover();
      await takeover;
      for (const outcome of await delayed)
        expect(outcome).toMatchObject({ status: 'rejected', reason: expect.any(TelegramAiPostingRunStopped) });

      // The live lease of worker B still authorizes nobody else.
      await expect(send('worker-a')).rejects.toThrow(TelegramAiPostingRunStopped);
      await expect(admit('worker-a')).rejects.toThrow(TelegramAiPostingRunStopped);
      expect(sent).toEqual([]);
      await admit('worker-b');
      await send('worker-b');
      expect(sent).toEqual(['worker-b']);
    } finally {
      await lease('worker-a', 60_000);
    }
  });

  it('blocks the settings commit after the locked read until dispatch starts, then releases before the response', async () => {
    await setStockOnly(false);
    let resolveResponse!: (result: string) => void;
    let markRead!: (pid: number) => void;
    let resumeDispatch!: () => void;
    const response = new Promise<string>((resolve) => { resolveResponse = resolve; });
    const read = new Promise<number>((resolve) => { markRead = resolve; });
    const resume = new Promise<void>((resolve) => { resumeDispatch = resolve; });
    type PausableReader = {
      $queryRaw<T>(query: TemplateStringsArray | Prisma.Sql, ...values: unknown[]): Promise<T>;
    };
    const fencedPrisma = {
      $transaction: (work: (tx: PausableReader) => Promise<unknown>) =>
        prisma.$transaction(async (tx) => {
          const [{ pid }] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
          return work({
            $queryRaw: async <T>(query: TemplateStringsArray | Prisma.Sql, ...values: unknown[]) => {
              const rows = await tx.$queryRaw<T>(query, ...values);
              markRead(pid);
              await resume;
              return rows;
            },
          });
        }),
    };
    let markSent!: () => void;
    const sent = new Promise<void>((resolve) => { markSent = resolve; });
    let committed = false;
    const sendsAfterCommit: boolean[] = [];
    const send = jest.fn(() => {
      sendsAfterCommit.push(committed);
      markSent();
      return response;
    });
    const dispatch = dispatchOrdinaryAutopilotRequest(fencedPrisma as never, workspaceId, channelId, 'worker-a', send);
    const readerPid = await read;
    const saving = setStockOnly(true).then(() => { committed = true; });
    try {
      let writerBlocked = false;
      for (let attempt = 0; attempt < 50 && !writerBlocked && !committed; attempt++) {
        const [row] = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
          SELECT EXISTS (
            SELECT 1 FROM pg_stat_activity WHERE ${readerPid} = ANY(pg_blocking_pids(pid))
          ) AS blocked`;
        writerBlocked = row.blocked;
        if (!writerBlocked) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(send).not.toHaveBeenCalled();
      resumeDispatch();
      await Promise.all([saving, sent]);
      expect(sendsAfterCommit).toEqual([false]);
      expect(writerBlocked).toBe(true);
    } finally {
      resumeDispatch();
      resolveResponse('received');
      await Promise.all([saving, dispatch]);
    }
  });
});
