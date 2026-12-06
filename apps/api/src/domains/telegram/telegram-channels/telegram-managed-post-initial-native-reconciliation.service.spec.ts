import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { WorkspaceRole } from '@prisma/client';
import { ForbiddenException } from '@nestjs/common';
import {
  initialNativeScheduleMatches,
  TelegramManagedPostInitialNativeReconciliationService,
} from './telegram-managed-post-initial-native-reconciliation.service';
import {
  ReconcileInitialNativeScheduleDto,
  VerifyLegacyNativeIdentityDto,
  TelegramManagedPostRecoveryController,
} from './telegram-managed-post-recovery.controller';

const scheduledAt = new Date(Date.now() + 86_400_000);
scheduledAt.setMilliseconds(0);
const receipt = { scheduledAt };
const photo = {
  kind: 'PHOTO',
  url: 'https://example.invalid/fixture.jpg',
};
const message = (
  id: string,
  text: string,
  groupedId: string | null = null,
) => ({
  id,
  text,
  html: text,
  groupedId,
  date: scheduledAt.toISOString(),
  hasMedia: groupedId !== null,
  mediaKind: groupedId ? 'MessageMediaPhoto' : null,
});

describe('Initial native schedule evidence', () => {
  it('accepts exact complete selected album and caption, rejecting partial and unrelated groups', () => {
    const post = {
      text: 'Original caption',
      imageUrls: [],
      mediaItems: [photo, photo],
    };
    const first = message('120', 'Original caption', 'photo-group');
    const second = message('121', '', 'photo-group');
    const remote = [first, second, message('122', 'unrelated')];
    expect(
      initialNativeScheduleMatches(post, receipt, ['120', '121'], remote),
    ).toBe(true);
    expect(initialNativeScheduleMatches(post, receipt, ['120'], remote)).toBe(
      false,
    );
    expect(
      initialNativeScheduleMatches(
        post,
        receipt,
        ['120', '121'],
        [first, second, message('123', '', 'photo-group')],
      ),
    ).toBe(false);
    expect(
      initialNativeScheduleMatches(
        post,
        receipt,
        ['120', '121'],
        [first, { ...second, groupedId: 'another-group' }],
      ),
    ).toBe(false);
  });

  it('rejects missing IDs, incorrect content, scheduled instant, incomplete or duplicate queue entries', () => {
    const post = { text: 'Original text', imageUrls: [], mediaItems: [] };
    const matching = message('999', 'Original text');
    expect(
      initialNativeScheduleMatches(post, receipt, ['999'], [matching]),
    ).toBe(true);
    for (const queue of [
      [],
      [{ ...matching, text: 'original text' }],
      [
        {
          ...matching,
          date: new Date(scheduledAt.getTime() + 1_000).toISOString(),
        },
      ],
      [{ ...matching, date: null }],
      [matching, matching],
      [matching, { ...message('1000', 'unrelated'), date: null }],
    ]) {
      expect(initialNativeScheduleMatches(post, receipt, ['999'], queue)).toBe(
        false,
      );
    }
    expect(
      initialNativeScheduleMatches(post, receipt, ['999', '999'], [matching]),
    ).toBe(false);
  });

  it('does not read another workspace or try a different sender on missing receipt', async () => {
    const prisma = {
      telegramManagedPost: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const access = { connectedAccount: jest.fn() };
    const remote = { getScheduledHistory: jest.fn() };
    const service = new TelegramManagedPostInitialNativeReconciliationService(
      prisma as never,
      access as never,
      remote as never,
    );
    await expect(
      service.reconcile({
        workspaceId: 'different-workspace',
        channelId: 'channel',
        postId: 'post',
        scheduledMessageIds: ['999'],
      }),
    ).rejects.toThrow('no new send');
    expect(prisma.telegramManagedPost.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'different-workspace',
          telegramChannelId: 'channel',
        }) as object,
      }),
    );
    expect(access.connectedAccount).not.toHaveBeenCalled();
    expect(remote.getScheduledHistory).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { scheduledMessageIds: [] },
    { scheduledMessageIds: ['1', '1'] },
    { scheduledMessageIds: ['1.2'] },
    { scheduledMessageIds: [10] },
  ])(
    'rejects malformed or duplicated IDs before routing: %j',
    async (input) => {
      expect(
        await validate(
          plainToInstance(ReconcileInitialNativeScheduleDto, input),
        ),
      ).not.toHaveLength(0);
    },
  );

  it('checks workspace owner role and routes the scoped IDs only after owner admission', async () => {
    const workspace = {
      requireWorkspaceRole: jest
        .fn()
        .mockRejectedValueOnce(new ForbiddenException())
        .mockResolvedValueOnce({ workspaceId: 'owned-workspace' }),
    };
    const service = {
      reconcile: jest.fn().mockResolvedValue({ postId: 'post' }),
    };
    const controller = new TelegramManagedPostRecoveryController(
      {} as never,
      {} as never,
      {} as never,
      service as never,
      workspace as never,
      {} as never,
      {} as never,
    );
    const user = { sub: 'user' } as never;
    const dto = { scheduledMessageIds: ['15'] };
    await expect(
      controller.reconcileInitialNativeSchedule(user, 'channel', 'post', dto),
    ).rejects.toThrow(ForbiddenException);
    expect(service.reconcile).not.toHaveBeenCalled();
    await controller.reconcileInitialNativeSchedule(
      user,
      'channel',
      'post',
      dto,
    );
    expect(workspace.requireWorkspaceRole).toHaveBeenCalledWith('user', [
      WorkspaceRole.owner,
    ]);
    expect(service.reconcile).toHaveBeenCalledWith({
      workspaceId: 'owned-workspace',
      channelId: 'channel',
      postId: 'post',
      scheduledMessageIds: ['15'],
    });
  });

  it('requires owner and does not let legacy verification body override selected scope', async () => {
    const workspace = {
      requireWorkspaceRole: jest
        .fn()
        .mockRejectedValueOnce(new ForbiddenException())
        .mockResolvedValueOnce({ workspaceId: 'owned' }),
    };
    const legacy = { verify: jest.fn().mockResolvedValue({ postId: 'post' }) };
    const controller = new TelegramManagedPostRecoveryController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      workspace as never,
      legacy as never,
      {} as never,
    );
    const user = { sub: 'user' } as never;
    const dto = {
      scheduledMessageIds: ['5'],
      originalTelegramUserId: '1234',
      originalTelegramChatId: '4255',
      workspaceId: 'different',
    };
    await expect(
      controller.verifyLegacyNativeIdentity(user, 'channel', 'post', dto),
    ).rejects.toThrow(ForbiddenException);
    expect(legacy.verify).not.toHaveBeenCalled();
    await controller.verifyLegacyNativeIdentity(user, 'channel', 'post', dto);
    expect(legacy.verify).toHaveBeenCalledWith({
      workspaceId: 'owned',
      channelId: 'channel',
      postId: 'post',
      scheduledMessageIds: ['5'],
      originalTelegramUserId: '1234',
      originalTelegramChatId: '4255',
    });
    expect(
      await validate(
        plainToInstance(VerifyLegacyNativeIdentityDto, {
          ...dto,
          originalTelegramUserId: 'invalid',
        }),
      ),
    ).not.toHaveLength(0);
  });
});
