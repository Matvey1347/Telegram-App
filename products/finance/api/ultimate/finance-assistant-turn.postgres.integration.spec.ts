import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FinanceConsumerRequestService } from '@consumer-finance/api/http/finance-consumer-request.service';
import { FinanceAssistantChatsController } from './finance-assistant-chats.controller';
import { FinanceAssistantChatsService } from './finance-assistant-chats.service';
import { FinanceAssistantEntryService } from './finance-assistant-entry.service';
import { FinanceUltimateController } from './finance-ultimate.controller';
import { FinanceUltimateService } from './finance-ultimate.service';

const connectionString = process.env.FINANCE_ASSISTANT_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;
const answer = { kind: 'ANSWER' as const, message: 'Keep a record of recurring expenses.' };
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

integration('Groshly assistant durable turn, with PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  const workspaces: string[] = [];

  beforeAll(() => {
    const url = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
        || !/^\/(telegram_system_qa_[a-zA-Z0-9_]+|finance_assistant_qa_[a-zA-Z0-9_]+)$/.test(url.pathname))
      throw new Error('Assistant integration requires an isolated local QA database');
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    second = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });

  afterEach(async () => {
    await db.workspace.deleteMany({ where: { id: { in: workspaces.splice(0) } } });
  });

  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  async function fixture() {
    const marker = randomUUID();
    const workspace = await db.workspace.create({
      data: { name: `Synthetic Groshly turn ${marker}`, primaryCurrency: 'EUR', timezone: 'UTC' },
    });
    workspaces.push(workspace.id);
    const bot = await db.telegramBotIntegration.create({ data: { workspaceId: workspace.id, label: 'Assistant QA' } });
    const user = await db.telegramBotUser.create({
      data: { workspaceId: workspace.id, botIntegrationId: bot.id, telegramUserId: marker },
    });
    const profile = await db.financeProfile.create({
      data: { botIntegrationId: bot.id, telegramBotUserId: user.id, defaultCurrency: 'EUR', timezone: 'UTC' },
    });
    const identity = {
      profileId: profile.id,
      workspaceId: workspace.id,
      botIntegrationId: bot.id,
      telegramBotUserId: user.id,
    };
    const chats = new FinanceAssistantChatsService(db as never);
    const chat = await chats.create(identity, 'Check my expenses', 'ADVICE', randomUUID());
    const input = { chatId: chat.id, turnId: randomUUID(), text: 'Which of my expenses recur?' };
    return { identity, chats, input };
  }

  async function host(
    identity: Awaited<ReturnType<typeof fixture>>['identity'],
    chats: FinanceAssistantChatsService,
    message: (...args: Parameters<FinanceUltimateService['message']>) => unknown,
  ): Promise<{ app: INestApplication; root: string }> {
    const module = await Test.createTestingModule({
      controllers: [FinanceUltimateController, FinanceAssistantChatsController],
      providers: [
        { provide: FinanceConsumerRequestService, useValue: { authenticate: () => identity } },
        { provide: FinanceAssistantChatsService, useValue: chats },
        { provide: FinanceUltimateService, useValue: { message } },
        { provide: FinanceAssistantEntryService, useValue: {} },
      ],
    }).compile();
    const app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    return { app, root: `http://127.0.0.1:${port}/finance-bots/${identity.botIntegrationId}/ultimate` };
  }

  it('finishes after an HTTP disconnect and replays the saved result through a fresh service instance', async () => {
    const { identity, chats, input } = await fixture();
    const entered = deferred();
    const finish = deferred();
    const provider = jest.fn(async (_identity, _input, stream: Parameters<FinanceUltimateService['message']>[2]) => {
      stream?.onMessageDelta('Keep a record');
      entered.resolve();
      await finish.promise;
      stream?.signal?.throwIfAborted();
      return answer;
    });
    const { app, root } = await host(identity, chats, provider);
    try {
      const browser = new AbortController();
      const response = await fetch(`${root}/message`, {
        method: 'POST',
        body: JSON.stringify(input),
        headers: { 'Content-Type': 'application/json' },
        signal: browser.signal,
      });
      await entered.promise;
      const reader = response.body!.getReader();
      expect((await reader.read()).done).toBe(false);
      browser.abort();
      await expect(reader.read()).rejects.toHaveProperty('name', 'AbortError');

      const other = new FinanceAssistantChatsService(second as never);
      const duplicateProvider = jest.fn();
      await expect(other.run(identity, input, duplicateProvider)).rejects.toHaveProperty('status', 409);
      expect(duplicateProvider).not.toHaveBeenCalled();
      expect(await other.turn(identity, input.chatId, input.turnId)).toMatchObject({ status: 'PENDING' });
      finish.resolve();
      const status = `${root}/chats/${input.chatId}/turns/${input.turnId}`;
      let recovered;
      for (let attempt = 0; attempt < 30; attempt += 1) {
        recovered = await fetch(status).then((reply) => reply.json());
        if (recovered.status === 'COMPLETE') break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(recovered).toMatchObject({ id: input.turnId, status: 'COMPLETE', result: answer, assistantText: answer.message });
      await expect(other.run(identity, input, duplicateProvider)).resolves.toEqual(answer);
      expect(provider).toHaveBeenCalledTimes(1);
      expect(duplicateProvider).not.toHaveBeenCalled();
    } finally {
      finish.resolve();
      await app.close();
    }
  });

  it('recovers a queued command and never replays a stale provider claim or changed payload', async () => {
    const { identity, chats, input } = await fixture();
    const stale = { ...input, turnId: randomUUID() };
    await db.financeAssistantTurn.createMany({
      data: [
        { chatId: input.chatId, requestId: input.turnId, userText: input.text, status: 'QUEUED' },
        { chatId: stale.chatId, requestId: stale.turnId, userText: stale.text, status: 'PENDING',
          assistantText: 'Recovered partial answer', updatedAt: new Date(Date.now() - 181_000) },
      ],
    });
    const model = jest.fn().mockResolvedValue(answer);
    const resumed = new FinanceAssistantChatsService(second as never);
    await expect(resumed.run(identity, { ...input, text: 'Changed request' }, model)).rejects.toHaveProperty('status', 409);
    const replays = await Promise.allSettled([resumed.run(identity, input, model), chats.run(identity, input, model)]);
    expect(replays.filter((replay) => replay.status === 'fulfilled').length).toBeGreaterThan(0);
    expect(model).toHaveBeenCalledTimes(1);
    await expect(resumed.turn(identity, stale.chatId, stale.turnId))
      .resolves.toMatchObject({ status: 'UNKNOWN', assistantText: 'Recovered partial answer', result: null });
    await expect(resumed.run(identity, stale, model)).rejects.toHaveProperty('status', 409);
    expect(model).toHaveBeenCalledTimes(1);
    const other = await fixture();
    await expect(resumed.turn(other.identity, input.chatId, input.turnId)).rejects.toHaveProperty('status', 404);
    await expect(resumed.cancel(other.identity, input.chatId, input.turnId)).rejects.toHaveProperty('status', 404);
  });

  it('persists explicit cancellation and a partial response without permitting another provider call', async () => {
    const { identity, chats, input } = await fixture();
    const entered = deferred();
    const fragment = 'The category breakdown will show your largest recurring expenses.';
    const provider = jest.fn(async (_history, _mode, signal: AbortSignal) => {
      entered.resolve();
      await new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
      return answer;
    });
    const result = chats.run(identity, input, provider, { partialText: () => fragment });
    const rejection = expect(result).rejects.toHaveProperty('name', 'AbortError');
    await entered.promise;
    const accepted = await chats.cancel(identity, input.chatId, input.turnId);
    expect(['CANCEL_REQUESTED', 'CANCELLED']).toContain(accepted.status);
    await rejection;
    expect(await chats.turn(identity, input.chatId, input.turnId)).toMatchObject({
      status: 'CANCELLED',
      assistantText: fragment,
      result: null,
    });
    await expect(new FinanceAssistantChatsService(second as never).run(identity, input, provider))
      .rejects.toHaveProperty('status', 409);
    expect(provider).toHaveBeenCalledTimes(1);
  });
});
