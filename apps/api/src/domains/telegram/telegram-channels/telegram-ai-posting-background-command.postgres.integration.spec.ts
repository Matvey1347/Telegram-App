import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { createTelegramAiPostingGenerationRun, findTelegramAiPostingCommand } from './telegram-ai-posting-generation-store';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

integration('AI posting manual command receipts on PostgreSQL', () => {
  let db: PrismaClient;
  let next: PrismaClient;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      throw new Error('An isolated PostgreSQL database is required');
    const connect = () => new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl! }) });
    db = connect();
    next = connect();
    await Promise.all([db.$connect(), next.$connect()]);
  });

  afterAll(async () => Promise.all([db?.$disconnect(), next?.$disconnect()]));

  it('coalesces concurrent exact requests, isolates actors and recovers after history is hidden', async () => {
    const marker = randomUUID();
    const workspace = await db.workspace.create({ data: { name: marker } });
    const actor = await db.user.create({
      data: { name: marker, email: `${marker}@example.invalid`, passwordHash: 'unusable' },
    });
    try {
      const assigned = await db.workspaceMember.create({ data: {
        workspaceId: workspace.id, userId: actor.id, role: 'admin',
      } });
      const channel = await db.telegramChannel.create({ data: {
        workspaceId: workspace.id, assignedMemberId: assigned.id, title: marker, autoSyncEnabled: false,
      } });
      const command = { commandActorId: actor.id, clientCommandId: randomUUID() };
      const scope = { workspaceId: workspace.id, telegramChannelId: channel.id };
      const admit = (client: PrismaClient, count = 2, key = command) =>
        createTelegramAiPostingGenerationRun(client as never, workspace.id, channel.id, count, 1, false, true, key);
      const [first, second] = await Promise.all([admit(db), admit(next)]);
      expect(first.id).toBe(second.id);
      expect([first.existing, second.existing].sort()).toEqual([false, true]);
      await expect(admit(next, 3)).rejects.toThrow('AI_POSTING_COMMAND_PAYLOAD_CHANGED');
      await expect(admit(next, 2, { ...command, clientCommandId: randomUUID() }))
        .rejects.toThrow('AI_POSTING_BACKGROUND_RUN_ACTIVE');
      await expect(findTelegramAiPostingCommand(next, scope, { ...command, commandActorId: randomUUID() }, 2))
        .resolves.toBeNull();
      await db.telegramAiPostingTestRun.update({
        where: { id: first.id }, data: { status: 'COMPLETED', historyHiddenAt: new Date() },
      });
      await expect(admit(next)).resolves.toMatchObject({ id: first.id, existing: true });
      expect(await db.telegramAiPostingTestRun.count({ where: scope })).toBe(1);
    } finally {
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.user.delete({ where: { id: actor.id } });
    }
  });
});
