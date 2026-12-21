import { TelegramExpiredNativeDuplicateService } from './telegram-expired-native-duplicate.service';

describe('expired native duplicate recovery', () => {
  it('rejects a published ID that is also the scheduled ID before reading Telegram', async () => {
    const post = {
      telegramScheduledMessageIds: ['101'],
      scheduledAt: new Date('2026-01-01T10:00:00Z'),
      sourceId: 'original',
      remoteImportKey: 'message:101',
      telegramChannel: { telegramChatId: '-100123' },
    };
    const prisma = {
      telegramManagedPost: { findFirst: jest.fn().mockResolvedValue(post) },
    };
    const workspace = {
      requireWorkspaceRole: jest
        .fn()
        .mockResolvedValue({ workspaceId: 'workspace' }),
    };
    const access = { connectedAccount: jest.fn() };
    const service = new TelegramExpiredNativeDuplicateService(
      prisma as never,
      workspace as never,
      access as never,
      {} as never,
      new Set(),
    );

    await expect(
      service.preview('owner', 'channel', 'post', '101'),
    ).rejects.toThrow('A distinct published message is required');
    expect(access.connectedAccount).not.toHaveBeenCalled();
  });
});

describe('expired native duplicate dispatch', () => {
  function fixture() {
    const scheduledAt = new Date('2026-01-01T10:00:00Z');
    const scheduled = {
      id: '101',
      date: scheduledAt.toISOString(),
      text: 'Identical caption',
      hasMedia: true,
      cancellationContentIdentity: 'exact-duplicate-content',
      cancellationPayload: { photoId: 'original' },
    };
    const published = {
      ...scheduled,
      id: '907',
      cancellationIdentity: 'published-photo-with-entities',
      date: '2026-01-01T10:00:31.000Z',
    };
    const post = {
      id: 'post',
      sourceId: 'original',
      remoteImportKey: 'message:101',
      telegramScheduledMessageIds: ['101'],
      scheduledAt,
      updatedAt: new Date('2026-01-01T10:02:00Z'),
      telegramChannel: { telegramChatId: '-100123' },
    };
    let claimed = false;
    const steps: string[] = [];
    const approvals = new Set<string>();
    const updateMany = jest.fn().mockImplementation(({ data }) => {
      if (data.deliveryClaimOwner) claimed = true;
      if (data.telegramRemoteStatus === 'MISSING') steps.push('reconciled');
      return { count: 1 };
    });
    const journal = {
      create: jest.fn().mockImplementation(() => steps.push('PREPARED')),
      updateMany: jest.fn().mockImplementation(({ data }) => {
        steps.push(data.evidence.outcome);
        return { count: 1 };
      }),
    };
    const prisma = {
      telegramManagedPost: {
        findFirst: jest
          .fn()
          .mockImplementation(({ where }) =>
            where.id === 'post' && !claimed ? post : null,
          ),
        updateMany,
      },
      telegramManagedPostLegacyWithdrawal: journal,
      $transaction: async (run: (tx: unknown) => Promise<unknown>) =>
        run(prisma),
    };
    const workspace = {
      requireWorkspaceRole: jest
        .fn()
        .mockResolvedValue({ workspaceId: 'workspace' }),
    };
    const access = {
      connectedAccount: jest.fn().mockResolvedValue({ telegramUserId: '555' }),
      mtprotoChannelReference: jest.fn().mockReturnValue(post.telegramChannel),
      accountCredentials: jest.fn().mockReturnValue({}),
    };
    const mtproto = {
      getScheduledHistory: jest.fn().mockResolvedValue([scheduled]),
      getPublishedIdentity: jest.fn().mockResolvedValue(published),
      deleteScheduledPost: jest.fn(),
    };
    const service = new TelegramExpiredNativeDuplicateService(
      prisma as never,
      workspace as never,
      access as never,
      mtproto as never,
      approvals,
    );
    const approve = async () => {
      const preview = await service.preview('owner', 'channel', 'post', '907');
      approvals.add(preview.approvalDigest);
      return {
        publishedId: '907',
        expectedRevision: preview.expectedRevision,
        approvedFingerprint: preview.approvedFingerprint,
      };
    };
    return {
      service,
      mtproto,
      scheduled,
      published,
      steps,
      updateMany,
      approve,
    };
  }

  it('journals the exact expired withdrawal and reads the preserved copy after acknowledgement', async () => {
    const f = fixture();
    f.mtproto.deleteScheduledPost.mockImplementation(async (request) => {
      expect(request.messageIds).toEqual(['101']);
      expect(request.scheduleAt).toBeUndefined();
      expect(
        request.operatorWithdrawal.expiredDuplicate.scheduledAt.toISOString(),
      ).toBe('2026-01-01T10:00:00.000Z');
      request.operatorWithdrawal.expiredDuplicate.verifyPublished(f.published);
      request.verifyBeforeDelete([f.scheduled]);
      await request.operatorWithdrawal.markDispatching();
      await request.operatorWithdrawal.recordDeletionAck();
      request.operatorWithdrawal.expiredDuplicate.verifyPublished(f.published);
    });
    const input = await f.approve();
    await expect(
      f.service.withdraw('owner', 'channel', 'post', input),
    ).resolves.toEqual({
      postId: 'post',
      publishedId: '907',
      status: 'withdrawn',
    });
    expect(f.steps).toEqual([
      'PREPARED',
      'DISPATCHING',
      'ACKED',
      'FINALIZED',
      'reconciled',
    ]);
    expect(f.mtproto.getPublishedIdentity).toHaveBeenLastCalledWith(
      expect.objectContaining({ messageId: '907' }),
    );
    expect(f.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          telegramScheduledMessageIds: [],
          telegramRemoteStatus: 'MISSING',
        }),
      }),
    );
  });

  it.each(['different photo ID', 'different hidden hashtag entity'])(
    'does not issue an approval digest for the same visible caption with a %s',
    async (difference) => {
      const f = fixture();
      f.mtproto.getPublishedIdentity.mockResolvedValue({
        ...f.published,
        cancellationContentIdentity: difference,
      });
      await expect(f.approve()).rejects.toThrow(
        'does not match the expired scheduled duplicate',
      );
      expect(f.mtproto.deleteScheduledPost).not.toHaveBeenCalled();
    },
  );

  it('rejects a changed published identity during readback even with the same caption and media type', async () => {
    const f = fixture();
    f.mtproto.deleteScheduledPost.mockImplementation(async (request) => {
      request.operatorWithdrawal.expiredDuplicate.verifyPublished(f.published);
      await request.operatorWithdrawal.markDispatching();
      await request.operatorWithdrawal.recordDeletionAck();
      request.operatorWithdrawal.expiredDuplicate.verifyPublished({
        ...f.published,
        cancellationIdentity: 'changed-caption-entities',
      });
    });
    const input = await f.approve();
    await expect(
      f.service.withdraw('owner', 'channel', 'post', input),
    ).rejects.toThrow('journal were retained');
    expect(f.steps).toEqual(['PREPARED', 'DISPATCHING', 'ACKED']);
  });

  it('retains the fence after unknown dispatch and refuses a second delete', async () => {
    const f = fixture();
    f.mtproto.deleteScheduledPost.mockImplementation(async (request) => {
      await request.operatorWithdrawal.markDispatching();
      throw new Error('connection lost');
    });
    const input = await f.approve();
    await expect(
      f.service.withdraw('owner', 'channel', 'post', input),
    ).rejects.toThrow('journal were retained');
    await expect(
      f.service.withdraw('owner', 'channel', 'post', input),
    ).rejects.toThrow('No eligible');
    expect(f.mtproto.deleteScheduledPost).toHaveBeenCalledTimes(1);
    expect(f.steps).toEqual(['PREPARED', 'DISPATCHING']);
  });
});
