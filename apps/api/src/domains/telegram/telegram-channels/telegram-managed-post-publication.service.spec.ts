import { ConflictException } from '@nestjs/common';
import { managedPostDeliveryContext } from './telegram-managed-post-delivery-context';
import { notifyManagedPostSchedulePersisted } from './managed-post-publication-wake';
import { TelegramManagedPostStatus } from '@prisma/client';
import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';
import { commitManualSchedule } from './telegram-managed-post-schedule-admission';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';

describe('channel branding before delivery (R240)', () => {
  const brandedAt = new Date('2026-12-28T10:05:00.000Z');
  const reviewed = '2026-12-28T10:00:00.000Z';
  const scheduledAt = '2099-01-01T10:00:00.000Z';
  function setup() {
    const order: string[] = [];
    const publisher = {
      publishManagedPost: jest.fn(async () => void order.push('publish')),
    };
    const branding = {
      apply: jest.fn(async () => {
        order.push('brand');
        return brandedAt;
      }),
    };
    const service = new TelegramManagedPostPublicationService(
      {
        telegramManagedPost: { findFirst: jest.fn(), updateMany: jest.fn() },
        telegramManagedPostSendOperation: { deleteMany: jest.fn() },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { workspace: async () => 'workspace-1' } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      publisher as never,
      branding as never,
    );
    return { service, publisher, branding, order };
  }

  it('brands a post before "publish now"', async () => {
    const { service, branding, order } = setup();
    await service.publishManagedPostNow('user-1', 'channel-1', 'post-1', {});
    expect(order).toEqual(['brand', 'publish']);
    expect(branding.apply).toHaveBeenCalledWith(
      expect.objectContaining({ postId: 'post-1', actorUserId: 'user-1' }),
    );
  });

  it('keeps a reviewed draft valid after branding it for a schedule', async () => {
    const { service, publisher, order } = setup();
    await service.scheduleManagedPost('user-1', 'channel-1', 'post-1', {
      scheduledAt,
      reviewedDraftUpdatedAt: reviewed,
    } as never);
    expect(order).toEqual(['brand', 'publish']);
    expect((publisher.publishManagedPost.mock.calls[0] as unknown[])[9]).toEqual(
      expect.objectContaining({ reviewedUpdatedAt: brandedAt }),
    );
  });

  it('brands a post on the autopilot bot path too', async () => {
    const { service, order } = setup();
    await service.scheduleManagedPost(
      'user-1',
      'channel-1',
      'post-1',
      { scheduledAt } as never,
      undefined,
      true,
    );
    expect(order).toEqual(['brand', 'publish']);
  });
});

describe('TelegramManagedPostPublicationService failure persistence', () => {
  it('requires the publisher to create a real Telegram native schedule', async () => {
    const scheduled = { id: 'post-1', scheduleMode: 'TELEGRAM_NATIVE' };
    const publisher = {
      publishManagedPost: jest.fn().mockResolvedValue(scheduled),
    };
    const service = new TelegramManagedPostPublicationService(
      { telegramManagedPost: { updateMany: jest.fn() } } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      publisher as never,
    );
    const scheduledAt = new Date('2026-09-08T12:00:00.000Z');

    await expect(
      service.scheduleManagedPostNatively(
        'workspace-1',
        'channel-1',
        'post-1',
        scheduledAt,
      ),
    ).resolves.toBe(scheduled);
    expect(publisher.publishManagedPost).toHaveBeenCalledWith(
      'workspace-1',
      'channel-1',
      'post-1',
      scheduledAt,
      'IMAGES_THEN_TEXT',
      undefined,
      true,
      undefined,
    );
  });

  it('makes a publisher preflight failure visible and retryable', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const publisher = {
      publishManagedPost: jest
        .fn()
        .mockRejectedValue(new Error('Production bot cannot post')),
    };
    const service = new TelegramManagedPostPublicationService(
      { telegramManagedPost: { updateMany } } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      publisher as never,
    );

    await expect(
      service.publishManagedPost('workspace-1', 'channel-1', 'post-1'),
    ).rejects.toThrow('Production bot cannot post');
    expect(updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: 'post-1',
        workspaceId: 'workspace-1',
        telegramChannelId: 'channel-1',
        OR: expect.arrayContaining([
          {
            status: TelegramManagedPostStatus.PUBLISHING,
            deliveryClaimOwner: null,
          },
        ]),
      }),
      data: {
        status: TelegramManagedPostStatus.FAILED,
        lastError: 'Production bot cannot post',
      },
    });
  });

  it.each(['publish', 'reschedule'])(
    '%s clears only definite rejections inside the authenticated workspace and channel',
    async (action) => {
      const rows = [
        ...['ACKED', 'UNKNOWN', 'STARTED', 'BLOCKED', 'REJECTED'].map(
          (status) => ({
            postId: 'post',
            workspaceId: 'workspace',
            channelId: 'channel',
            status,
          }),
        ),
        {
          postId: 'post',
          workspaceId: 'other-workspace',
          channelId: 'channel',
          status: 'BLOCKED',
        },
        {
          postId: 'post',
          workspaceId: 'workspace',
          channelId: 'other-channel',
          status: 'REJECTED',
        },
      ];
      const deleteMany = jest.fn(async ({ where }) => {
        for (let index = rows.length - 1; index >= 0; index -= 1) {
          const row = rows[index];
          if (
            row.postId === where.postId &&
            row.workspaceId === where.workspaceId &&
            row.channelId === where.channelId &&
            where.status.in.includes(row.status)
          )
            rows.splice(index, 1);
        }
        return { count: 2 };
      });
      const publisher = {
        publishManagedPost: jest.fn().mockResolvedValue({ id: 'post' }),
      };
      const service = new TelegramManagedPostPublicationService(
        {
          telegramManagedPostSendOperation: { deleteMany },
          telegramManagedPost: {
            findFirst: jest.fn().mockResolvedValue(null),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
        } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        { workspace: jest.fn().mockResolvedValue('workspace') } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        publisher as never,
      );
      if (action === 'publish')
        await service.publishManagedPostNow('user', 'channel', 'post', {});
      else
        // Scheduling resets them inside its own success transaction.
        await commitManualSchedule(
          { telegramManagedPostSendOperation: { deleteMany } } as never,
          {
            id: 'post',
            workspaceId: 'workspace',
            telegramChannelId: 'channel',
          },
          { publicationSlotId: null },
        );
      expect(
        rows
          .filter(
            (row) =>
              row.workspaceId === 'workspace' && row.channelId === 'channel',
          )
          .map((row) => row.status),
      ).toEqual(['ACKED', 'UNKNOWN', 'STARTED']);
      expect(rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            workspaceId: 'other-workspace',
            status: 'BLOCKED',
          }),
          expect.objectContaining({
            channelId: 'other-channel',
            status: 'REJECTED',
          }),
        ]),
      );
      expect(publisher.publishManagedPost).toHaveBeenCalledTimes(
        action === 'publish' ? 1 : 0,
      );
    },
  );

  it.each([
    ['a live foreign claim', 'dispatcher:other', 60_000, true],
    ['an expired claim', 'dispatcher:other', -60_000, false],
    ['no claim', null, 0, false],
  ])(
    'manual publish with %s: 409 only for a live claim, before any write',
    async (_name, owner, ttlMs, rejected) => {
      const deleteMany = jest.fn().mockResolvedValue({ count: 0 });
      const publisher = {
        publishManagedPost: jest.fn().mockResolvedValue({ id: 'post' }),
      };
      const service = new TelegramManagedPostPublicationService(
        {
          telegramManagedPostSendOperation: { deleteMany },
          telegramManagedPost: {
            findFirst: jest.fn().mockResolvedValue({
              deliveryClaimOwner: owner,
              deliveryClaimExpiresAt: owner
                ? new Date(Date.now() + ttlMs)
                : null,
            }),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
        } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        { workspace: jest.fn().mockResolvedValue('workspace') } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        publisher as never,
      );
      const call = service.publishManagedPostNow('user', 'channel', 'post', {});
      if (rejected) {
        await expect(call).rejects.toBeInstanceOf(ConflictException);
        expect(deleteMany).not.toHaveBeenCalled();
        expect(publisher.publishManagedPost).not.toHaveBeenCalled();
      } else {
        await expect(call).resolves.toEqual({ id: 'post' });
        expect(publisher.publishManagedPost).toHaveBeenCalledTimes(1);
      }
    },
  );

  it('lets the claim owner itself publish without a 409', async () => {
    const publisher = {
      publishManagedPost: jest.fn().mockResolvedValue({ id: 'post' }),
    };
    const service = new TelegramManagedPostPublicationService(
      {
        telegramManagedPostSendOperation: {
          deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        telegramManagedPost: {
          findFirst: jest.fn().mockResolvedValue({
            deliveryClaimOwner: 'dispatcher:self',
            deliveryClaimExpiresAt: new Date(Date.now() + 60_000),
          }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { workspace: jest.fn().mockResolvedValue('workspace') } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      publisher as never,
    );
    await expect(
      managedPostDeliveryContext.run(
        {
          postId: 'post',
          owner: 'dispatcher:self',
          signal: new AbortController().signal,
        },
        () => service.publishManagedPostNow('user', 'channel', 'post', {}),
      ),
    ).resolves.toEqual({ id: 'post' });
  });

  it('wakes ad-sale reconciliation after a linked post is published', () => {
    const wake = jest.fn();
    scheduledTaskWakeNotifier.on('changed', wake);
    try {
      notifyManagedPostSchedulePersisted({}, undefined, true);
    } finally {
      scheduledTaskWakeNotifier.off('changed', wake);
    }

    expect(wake).toHaveBeenCalledWith('telegram_ad_sales.due_deletions');
  });

  it('rejects a publication slot already reserved by another post', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-14T08:00:00.000Z'));
    const publisher = { publishManagedPost: jest.fn() };
    const service = new TelegramManagedPostPublicationService(
      {
        telegramManagedPostSendOperation: {
          deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        telegramPublicationScheduleSlot: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'slot-1',
            time: '12:00',
            schedule: { workspace: { timezone: 'UTC' } },
          }),
        },
        telegramManagedPost: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'post-2',
            title: 'Already planned',
          }),
          updateMany: jest.fn(),
        },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { workspace: jest.fn().mockResolvedValue('workspace-1') } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      publisher as never,
    );
    try {
      await expect(
        service.scheduleManagedPost('user-1', 'channel-1', 'post-1', {
          scheduledAt: '2026-09-20T12:00:00.000Z',
          publicationSlotId: 'slot-1',
        }),
      ).rejects.toThrow('Publication slot is already used');
      expect(
        (service as any).prisma.telegramManagedPost.findFirst,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.not.objectContaining({
            publicationSlotId: expect.anything(),
          }),
        }),
      );
      expect(publisher.publishManagedPost).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('accepts the same local slot time after the Kyiv autumn DST transition', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-10-20T08:00:00.000Z'));
    const publisher = {
      publishManagedPost: jest.fn().mockResolvedValue({ id: 'post-1' }),
    };
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const service = new TelegramManagedPostPublicationService(
      {
        telegramManagedPostSendOperation: {
          deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        telegramPublicationScheduleSlot: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'slot-1',
            time: '07:10',
            schedule: { workspace: { timezone: 'Europe/Kyiv' } },
          }),
        },
        telegramManagedPost: {
          findFirst: jest.fn().mockResolvedValue(null),
          updateMany,
        },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { workspace: jest.fn().mockResolvedValue('workspace-1') } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      publisher as never,
    );
    try {
      await expect(
        service.scheduleManagedPost('user-1', 'channel-1', 'post-1', {
          scheduledAt: '2026-10-25T07:10:00+02:00',
          publicationSlotId: 'slot-1',
        }),
      ).resolves.toEqual({ id: 'post-1' });
      expect(updateMany).not.toHaveBeenCalled();
      expect(publisher.publishManagedPost).toHaveBeenCalledWith(
        'workspace-1',
        'channel-1',
        'post-1',
        new Date('2026-10-25T05:10:00.000Z'),
        'IMAGES_THEN_TEXT',
        'user-1',
        false,
        expect.any(Function),
        undefined,
        { publicationSlotId: 'slot-1' },
      );
    } finally {
      jest.useRealTimers();
    }
  });
});
