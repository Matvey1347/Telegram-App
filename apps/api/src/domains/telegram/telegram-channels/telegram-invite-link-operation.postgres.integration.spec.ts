import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramInviteLinkOperationWorker } from './telegram-invite-link-operation-worker.service';
import { TelegramInviteLinkOperationsService } from './telegram-invite-link-operations.service';
import type { TelegramInviteLinkCreatorService } from '@api/telegram/shared/invites/telegram-invite-link-creator.service';

const databaseUrl = process.env.INVITE_LINK_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;
type CreateInput = Parameters<TelegramInviteLinkCreatorService['create']>[0];

integration('Durable invite link export on PostgreSQL', () => {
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

  it('resumes confirmed projection, preserves lost outcomes and cancels unsent stages', async () => {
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
        workspaceId: workspace.id, assignedMemberId: assigned.id, title: marker, telegramChatId: '-1001234567890',
      } });
      const account = await db.telegramUserAccountIntegration.create({ data: {
        workspaceId: workspace.id, assignedMemberId: assigned.id, label: marker,
        apiId: '123', apiHashEncrypted: 'fixture', apiHashIv: 'fixture', apiHashAuthTag: 'fixture',
        sessionEncrypted: 'fixture', sessionIv: 'fixture', sessionAuthTag: 'fixture',
        telegramUserId: '123456789', status: 'connected',
      } });
      await db.telegramChannelSourceAccess.create({ data: {
        workspaceId: workspace.id, channelId: channel.id, sourceId: account.id, sourceType: 'MTPROTO',
        canManageInviteLinks: true,
      } });
      const workspaceResolver = { resolveWorkspaceIdForUser: async () => workspace.id };
      const moduleRef = {
        registerRequestByContextId: jest.fn(),
        resolve: async () => ({ connectedAccount: async () => account, accountCredentials: () => ({}) }),
      };
      let externalSends = 0;
      let acknowledgeLate!: () => Promise<void>;
      const transport = jest.fn(async (request: CreateInput) => {
        await request.durable!.beforeExport();
        externalSends += 1;
        const receipt = {
          url: `https://t.me/+${marker.replace(/-/g, '')}${externalSends}`, title: request.title,
          telegramCreatorUserId: account.telegramUserId!, creatorUsername: null,
          creatorFirstName: null, creatorLastName: null, creatorPhotoUrl: null,
          createdAt: new Date(), startDate: null, expireDate: null, usageLimit: null,
          usage: 0, requested: 0, requestNeeded: false, permanent: false, revoked: false,
        };
        if (request.title === 'Lost receipt') {
          acknowledgeLate = () => request.durable!.onExported(receipt);
          throw new Error('controlled lost response');
        }
        await request.durable!.onExported(receipt);
        return receipt;
      });
      // Keep worker wake deterministic without timers. Production due
      // scheduling uses the same processNext and database store.
      const workerFor = (client: PrismaClient) => {
        const worker = new TelegramInviteLinkOperationWorker(client as never, moduleRef as never, { create: transport } as never);
        jest.spyOn(worker, 'wake').mockImplementation(() => undefined);
        return worker;
      };
      const old = workerFor(db);
      const successor = workerFor(next);
      const serviceFor = (client: PrismaClient, worker: TelegramInviteLinkOperationWorker) =>
        new TelegramInviteLinkOperationsService(client as never, workspaceResolver as never, { scoreSource: () => 1 } as never, worker);
      const first = serviceFor(db, old);
      const second = serviceFor(next, successor);
      const input = {
        clientCommandId: `${Date.now()}:${randomUUID()}`,
        items: ['Confirmed receipt', 'Lost receipt'].map((title) => ({ channelId: channel.id, title })),
      };
      const requests = await Promise.all([first.admit(actor.id, input), second.admit(actor.id, input)]);
      const id = requests[0].id;
      expect(requests[1].id).toBe(id);
      await expect(first.admit(actor.id, { ...input, items: [input.items[0]] })).rejects.toHaveProperty('status', 409);
      await expect(first.detail(randomUUID(), id)).rejects.toHaveProperty('status', 404);
      // Claim order across the two due items may vary. Drive both exports
      // plus the separate projection and observe the exact projected link.
      await Promise.all([old.processNext(), successor.processNext()]);
      await successor.processNext();
      expect(transport).toHaveBeenCalledTimes(2);
      expect(await db.telegramInviteLink.count({ where: { workspaceId: workspace.id } })).toBe(1);
      const acknowledged = await db.telegramInviteLinkStage.findFirstOrThrow({
        where: { operationId: id, title: 'Confirmed receipt' },
      });
      expect(acknowledged.phase).toBe('SUCCESS');
      const started = await db.telegramInviteLinkStage.findFirstOrThrow({
        where: { operationId: id, title: 'Lost receipt' },
      });
      expect(started.phase).toBe('STARTED');
      await db.telegramInviteLinkStage.update({
        where: { id: started.id }, data: { dueAt: new Date(0) },
      });
      await successor.processNext();
      await expect(successor.processNext()).resolves.toBe(false);
      expect(transport).toHaveBeenCalledTimes(2);
      expect(await second.detail(actor.id, id)).toMatchObject({
        status: 'PARTIAL', completed: 2,
        items: [{ status: 'SUCCESS', result: { id: acknowledged.resultId } }, { status: 'UNKNOWN' }],
      });

      // Replaying the retry control cannot turn UNKNOWN into a sendable stage.
      await expect(second.retry(actor.id, id)).resolves.toMatchObject({
        status: 'PARTIAL', items: [{ status: 'SUCCESS' }, { status: 'UNKNOWN' }],
      });
      await expect(second.admit(actor.id, { clientCommandId: `${Date.now()}:${randomUUID()}`, items: [input.items[1]] })).rejects.toHaveProperty('status', 409);
      await expect(successor.processNext()).resolves.toBe(false);

      await acknowledgeLate();
      await expect(successor.processNext()).resolves.toBe(true);
      await acknowledgeLate();
      await expect(successor.processNext()).resolves.toBe(false);
      await expect(second.detail(actor.id, id)).resolves.toMatchObject({
        status: 'SUCCESS', items: [{ status: 'SUCCESS' }, { status: 'SUCCESS' }],
      });
      expect(await db.telegramInviteLink.count({ where: { workspaceId: workspace.id } })).toBe(2);
      expect(externalSends).toBe(2);

      const retryableInput = {
        clientCommandId: `${Date.now()}:${randomUUID()}`,
        items: [{ channelId: channel.id, title: 'Temporary access loss' }],
      };
      const retryable = await first.admit(actor.id, retryableInput);
      await db.telegramUserAccountIntegration.update({
        where: { id: account.id }, data: { status: 'pending' },
      });
      // Scope and identity are checked again before STARTED.
      await old.processNext();
      expect(await second.detail(actor.id, retryable.id)).toMatchObject({
        status: 'FAILED', items: [{ status: 'FAILED', canRetry: true }],
      });
      await db.telegramUserAccountIntegration.update({
        where: { id: account.id }, data: { status: 'connected' },
      });
      const [retryOne, retryTwo] = await Promise.all([
        first.retry(actor.id, retryable.id), second.retry(actor.id, retryable.id),
      ]);
      expect(retryOne.items[0].status).toBe('PENDING');
      expect(retryTwo.items[0].status).toBe('PENDING');
      await expect(successor.processNext()).resolves.toBe(true);
      await expect(successor.processNext()).resolves.toBe(true);
      expect(await second.detail(actor.id, retryable.id)).toMatchObject({
        status: 'SUCCESS', items: [{ status: 'SUCCESS' }],
      });

      const cancellation = await first.admit(actor.id, {
        ...input, clientCommandId: `${Date.now()}:${randomUUID()}`, items: [input.items[0]],
      });
      await expect(second.cancel(actor.id, cancellation.id)).resolves.toMatchObject({ status: 'CANCELLED' });
      await expect(successor.processNext()).resolves.toBe(false);
      expect(externalSends).toBe(3);

      const projection = await first.admit(actor.id, { clientCommandId: `${Date.now()}:${randomUUID()}`, items: [{ channelId: channel.id, title: 'Projection access recovers' }] });
      await old.processNext();
      await db.telegramChannel.update({ where: { id: channel.id }, data: { isActive: false } });
      await successor.processNext();
      expect(await second.detail(actor.id, projection.id)).toMatchObject({ status: 'FAILED', items: [{ status: 'UNKNOWN', retryProjection: true, canRetry: true }] });
      await db.telegramChannel.update({ where: { id: channel.id }, data: { isActive: true } });
      await second.retry(actor.id, projection.id);
      await successor.processNext();
      expect(await first.detail(actor.id, projection.id)).toMatchObject({ status: 'SUCCESS', items: [{ status: 'SUCCESS' }] });
      expect(externalSends).toBe(4);

      // A bounded history cleanup must preserve uncertain evidence and prevent
      // a very old client command from silently admitting another export.
      const past = new Date(Date.now() - 48 * 60 * 60_000);
      const stale = Array.from({length: 25}, (_, index) => ({
        id: randomUUID(), workspaceId: workspace.id, actorUserId: actor.id,
        clientCommandId: `${+past}:${randomUUID()}`, requestHash: '0'.repeat(64), createdAt: new Date(+past + index),
      }));
      await db.telegramInviteLinkOperation.createMany({ data: stale });
      await db.telegramInviteLinkStage.createMany({data: stale.map((operation, index) => ({
        id: randomUUID(), operationId: operation.id, ordinal: 0,
        channelId: channel.id, telegramChatId: channel.telegramChatId!, accountId: account.id, telegramUserId: account.telegramUserId!,
        title: `Old fixture ${index}`, requestNeeded: true, phase: index === 0 ? 'UNKNOWN' : 'CANCELLED', updatedAt: past,
        ...(index === 0 && { errorCode: 'REMOTE_OUTCOME_UNKNOWN', attempts: 1, owner: randomUUID() }),
      }))});
      const newOperation = await first.admit(actor.id, { clientCommandId: `${Date.now()}:${randomUUID()}`, items: [{channelId:channel.id,title:'Trigger history cleanup'}] });
      await second.cancel(actor.id, newOperation.id);
      expect(await db.telegramInviteLinkOperation.count({where:{id:{in:stale.map(row=>row.id)}}})).toBeLessThan(stale.length);
      expect(await first.detail(actor.id, stale[0].id)).toMatchObject({items:[{status:'UNKNOWN'}]});
      expect((await first.list(actor.id)).map(row=>row.id)).toContain(stale[0].id);
      const pruned = stale[1];
      expect(await db.telegramInviteLinkOperation.findUnique({where:{id:pruned.id}})).toBeNull();
      await expect(first.admit(actor.id,{clientCommandId:pruned.clientCommandId,items:[{channelId:channel.id,title:'Old fixture 1'}]})).rejects.toHaveProperty('status',400);
      expect(externalSends).toBe(4);
    } finally {
      await db.telegramInviteLink.deleteMany({ where: { workspaceId: workspace.id } });
      await db.telegramUserAccountIntegration.deleteMany({ where: { workspaceId: workspace.id } });
      await db.telegramChannel.deleteMany({ where: { workspaceId: workspace.id } });
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.user.delete({ where: { id: actor.id } });
    }
  });
});
