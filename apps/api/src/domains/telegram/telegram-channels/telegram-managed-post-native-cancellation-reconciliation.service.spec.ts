import { ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { matchesCancelledNativePublication } from './telegram-managed-post-native-cancellation-reconciliation.service';
import {
  ReconcileNativeCancellationPublicationDto,
  TelegramManagedPostRecoveryController,
} from './telegram-managed-post-recovery.controller';

describe('Published native cancellation proof', () => {
  const bookedSecond = new Date('2026-11-01T12:00:00.000Z');
  const media = { kind: 'PHOTO', url: 'https://example.invalid/image.jpg' };
  const post = {
    text: 'Original caption',
    imageUrls: [],
    mediaItems: [media, media],
  };
  const message = (id: string, text: string) => ({
    id,
    text,
    html: text,
    date: bookedSecond.toISOString(),
    isScheduled: false,
    hasMedia: true,
    mediaKind: 'MessageMediaPhoto',
    groupedId: 'entire-album',
  });
  it('requires complete matching remote album and exact independently supplied IDs', () => {
    const first = message('1', 'Original caption');
    const second = message('2', '');
    const history = {
      published: [first, second],
      recentPublished: [first, second],
      recentPublishedComplete: true,
      scheduled: [],
    };
    const input = {
      history,
      post,
      logical: post,
      bookedSecond,
      ids: ['1', '2'],
    };
    expect(matchesCancelledNativePublication(input)).toBe(true);
    expect(
      matchesCancelledNativePublication({
        ...input,
        history: {
          ...history,
          recentPublished: [first, second, message('3', '')],
        },
      }),
    ).toBe(false);
    expect(
      matchesCancelledNativePublication({
        ...input,
        history: {
          ...history,
          published: [
            first,
            {
              ...second,
              date: new Date(bookedSecond.getTime() + 1000).toISOString(),
            },
          ],
        },
      }),
    ).toBe(false);
    expect(
      matchesCancelledNativePublication({
        ...input,
        logical: { ...post, text: 'Other logical post' },
      }),
    ).toBe(false);
    expect(
      matchesCancelledNativePublication({
        ...input,
        history: { ...history, recentPublishedComplete: false },
      }),
    ).toBe(false);
  });

  it('rejects malformed IDs and authorizes only the selected workspace owner', async () => {
    expect(
      await validate(
        plainToInstance(ReconcileNativeCancellationPublicationDto, {
          publishedMessageIds: ['1', '1'],
        }),
      ),
    ).not.toHaveLength(0);
    const workspace = {
      requireWorkspaceRole: jest
        .fn()
        .mockRejectedValueOnce(new ForbiddenException())
        .mockResolvedValueOnce({ workspaceId: 'owned' }),
    };
    const service = {
      reconcile: jest.fn().mockResolvedValue({ postId: 'post' }),
    };
    const controller = new TelegramManagedPostRecoveryController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      workspace as never,
      {} as never,
      service as never,
    );
    const input = {
      publishedMessageIds: ['15'],
      workspaceId: 'foreign',
      channelId: 'foreign',
    };
    const user = { sub: 'actor' } as never;
    await expect(
      controller.reconcileNativeCancellationPublication(
        user,
        'channel',
        'post',
        input,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(service.reconcile).not.toHaveBeenCalled();
    await controller.reconcileNativeCancellationPublication(
      user,
      'channel',
      'post',
      input,
    );
    expect(workspace.requireWorkspaceRole).toHaveBeenCalledWith('actor', [
      'owner',
    ]);
    expect(service.reconcile).toHaveBeenCalledWith({
      workspaceId: 'owned',
      channelId: 'channel',
      postId: 'post',
      publishedMessageIds: ['15'],
    });
  });
});
