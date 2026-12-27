import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramInviteProbeGuard } from './telegram-invite-probe-guard';
import { TelegramCrmAccountCapabilitiesService } from '../telegram-crm/telegram-crm-account-capabilities.service';
import { TelegramUserAccountsService } from '../telegram-user-accounts/telegram-user-accounts.service';

const url = process.env.ADVERTISER_LINKS_TEST_DATABASE_URL;
(url ? describe : describe.skip)('invite preview reservation', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let accountId: string;
  beforeAll(async () => {
    const target = new URL(url!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      !/^\/(e2e_[a-z0-9_]+|telegram_system_qa_ci)$/.test(target.pathname)
    )
      throw new Error('Disposable localhost database required');
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    workspaceId = (
      await db.workspace.create({ data: { name: `preview-${randomUUID()}` } })
    ).id;
    accountId = (
      await db.telegramUserAccountIntegration.create({
        data: {
          workspaceId,
          label: 'reader',
          apiId: '1',
          apiHashEncrypted: 'a',
          apiHashIv: 'b',
          apiHashAuthTag: 'c',
          sessionEncrypted: 'd',
          sessionIv: 'e',
          sessionAuthTag: 'f',
          status: 'connected',
          mtprotoPublishingEnabled: false,
        },
      })
    ).id;
  });
  afterAll(async () => {
    if (workspaceId) await db.workspace.delete({ where: { id: workspaceId } });
    await db?.$disconnect();
  });

  it('atomically excludes publishing while a preview owns the account', async () => {
    const guard = new TelegramInviteProbeGuard(db as never);
    const reservation = await guard.reserve(workspaceId);
    expect(reservation?.id).toBe(accountId);
    const enabled = await db.telegramUserAccountIntegration.updateMany({
      where: { id: accountId, inviteProbeToken: null },
      data: { mtprotoPublishingEnabled: true },
    });
    expect(enabled.count).toBe(0);
    await guard.release(workspaceId, accountId, reservation!.token);
    expect(
      (
        await db.telegramUserAccountIntegration.updateMany({
          where: { id: accountId, inviteProbeToken: null },
          data: { mtprotoPublishingEnabled: true },
        })
      ).count,
    ).toBe(1);
    expect(await guard.reserve(workspaceId)).toBeNull();
  });

  it('does not allow reservation and publication enablement to win the same race', async () => {
    const guard = new TelegramInviteProbeGuard(db as never);
    for (let i = 0; i < 10; i++) {
      await db.telegramUserAccountIntegration.update({
        where: { id: accountId },
        data: { mtprotoPublishingEnabled: false },
      });
      const [reservation, enabled] = await Promise.all([
        guard.reserve(workspaceId),
        db.telegramUserAccountIntegration.updateMany({
          where: { id: accountId, inviteProbeToken: null },
          data: { mtprotoPublishingEnabled: true },
        }),
      ]);
      expect(Boolean(reservation) && enabled.count === 1).toBe(false);
      if (reservation)
        await guard.release(workspaceId, accountId, reservation.token);
    }
  });

  it('blocks the real account capability operation while reserved', async () => {
    await db.telegramUserAccountIntegration.update({
      where: { id: accountId },
      data: { mtprotoPublishingEnabled: false },
    });
    const guard = new TelegramInviteProbeGuard(db as never);
    const reservation = await guard.reserve(workspaceId);
    expect(reservation).not.toBeNull();
    const capabilities = new TelegramCrmAccountCapabilitiesService(
      db as never,
      {
        require: async () => ({ workspaceId }),
        requireOwnOrAny: async () => undefined,
      } as never,
      {
        find: () =>
          db.telegramUserAccountIntegration.findUnique({
            where: { id: accountId },
          }),
      } as never,
      { wake: jest.fn() } as never,
    );
    await expect(
      capabilities.update('user', accountId, {
        mtprotoPublishingEnabled: true,
      }),
    ).rejects.toThrow('preview');
    await guard.release(workspaceId, accountId, reservation!.token);
    await expect(
      capabilities.update('user', accountId, {
        mtprotoPublishingEnabled: true,
      }),
    ).resolves.toMatchObject({ mtprotoPublishingEnabled: true });
  });

  it('blocks promotion to priority publisher while reserved', async () => {
    await db.telegramUserAccountIntegration.update({
      where: { id: accountId },
      data: { mtprotoPublishingEnabled: false },
    });
    const guard = new TelegramInviteProbeGuard(db as never);
    const reservation = await guard.reserve(workspaceId);
    expect(reservation).not.toBeNull();
    const service = new TelegramUserAccountsService(
      db as never,
      { resolveWorkspaceIdForUser: () => workspaceId } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await expect(
      service.update('user', accountId, { isPriorityPublisher: true }),
    ).rejects.toThrow('preview');
    await guard.release(workspaceId, accountId, reservation!.token);
  });

  it('does not reserve an account that has posted before', async () => {
    await db.telegramUserAccountIntegration.update({
      where: { id: accountId },
      data: { mtprotoPublishingEnabled: false },
    });
    const user = await db.user.create({
      data: {
        email: `${randomUUID()}@example.invalid`,
        name: 'fixture',
        passwordHash: 'unused',
      },
    });
    try {
      const member = await db.workspaceMember.create({
        data: { workspaceId, userId: user.id, role: 'owner' },
      });
      const channel = await db.telegramChannel.create({
        data: { workspaceId, title: 'fixture', assignedMemberId: member.id },
      });
      const post = await db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: channel.id,
          assignedMemberId: member.id,
          title: 'fixture',
          sourceType: 'MTPROTO',
          sourceId: accountId,
        },
      });
      expect(
        await new TelegramInviteProbeGuard(db as never).reserve(workspaceId),
      ).toBeNull();
      await db.telegramManagedPost.delete({ where: { id: post.id } });
      await db.telegramChannel.delete({ where: { id: channel.id } });
    } finally {
      await db.user.delete({ where: { id: user.id } });
    }
  });

  it('does not reserve accounts with channel deletion rights', async () => {
    await db.telegramUserAccountIntegration.update({
      where: { id: accountId },
      data: { mtprotoPublishingEnabled: false },
    });
    const channel = await db.telegramChannel.create({
      data: { workspaceId, title: 'fixture' },
    });
    await db.telegramChannelSourceAccess.create({
      data: {
        workspaceId,
        channelId: channel.id,
        sourceId: accountId,
        sourceType: 'MTPROTO',
        canDeleteMessages: true,
      },
    });
    expect(
      await new TelegramInviteProbeGuard(db as never).reserve(workspaceId),
    ).toBeNull();
  });

  it('does not reserve a CRM account that may already own the session', async () => {
    await db.telegramChannelSourceAccess.deleteMany({
      where: { workspaceId, sourceId: accountId },
    });
    await db.telegramUserAccountIntegration.update({
      where: { id: accountId },
      data: { mtprotoPublishingEnabled: false, crmSyncEnabled: true },
    });
    expect(
      await new TelegramInviteProbeGuard(db as never).reserve(workspaceId),
    ).toBeNull();
  });
});
