import 'reflect-metadata';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CrossPromotionPlanSchedulingService } from './cross-promotion-plan-scheduling.service';
import { saveRefusal } from './cross-promotion-save-refusal';

const payload = {
  kind: 'DIRECT_MUTUAL' as const,
  title: 'Mutual promotion',
  publisherChannelIds: ['channel-1', 'channel-2'],
  partnerChannelIds: ['partner-1'],
  targets: [
    {
      telegramChannelId: 'target-1',
      promoId: 'promo-1',
      inviteLinkId: 'link-1',
    },
  ],
  publicationPost: {
    title: 'Partner post',
    text: 'Text',
    imageUrls: [],
    buttonRows: [
      [
        {
          text: 'Join',
          url: 'https://t.me/example',
          style: 'default' as const,
        },
      ],
    ],
    publisherPlacements: [
      {
        telegramChannelId: 'channel-1',
        scheduledAt: '2026-09-15T08:00:00.000Z',
        deleteAt: '2026-09-17T08:00:00.000Z',
      },
      {
        telegramChannelId: 'channel-2',
        scheduledAt: '2026-09-15T09:00:00.000Z',
        deleteAt: '2026-09-16T09:00:00.000Z',
      },
    ],
  },
  scheduledAt: '2026-09-15T08:00:00.000Z',
};

function setup() {
  const plan = { id: 'plan-1' };
  const plans = {
    validateForScheduling: jest.fn().mockResolvedValue(undefined),
    create: jest.fn().mockResolvedValue(plan),
    savePlacements: jest
      .fn()
      .mockResolvedValue({ ...plan, status: 'SCHEDULED' }),
    remove: jest.fn().mockResolvedValue({ id: 'plan-1' }),
    removalContext: jest.fn().mockResolvedValue({
      workspaceId: 'workspace-1',
      remotePostIds: [],
    }),
    placementsForReschedule: jest.fn().mockResolvedValue([
      {
        telegramChannelId: 'old-channel',
        managedPostId: 'old-post',
        postGroupId: 'old-group',
        publicationId: 'legacy-publisher-publication',
      },
    ]),
    publicationScheduleForUpdate: jest.fn().mockResolvedValue([
      {
        telegramChannelId: 'channel-1',
        scheduledAt: '2026-09-15T08:00:00.000Z',
      },
      {
        telegramChannelId: 'channel-2',
        scheduledAt: '2026-09-15T09:00:00.000Z',
      },
    ]),
    managedPostsForPublicationUpdate: jest.fn().mockResolvedValue([
      {
        id: 'old-post',
        telegramChannelId: 'old-channel',
        title: 'Partner post',
        text: 'Text',
        imageUrls: [],
        mediaItems: [],
        buttonRows: [
          [{ text: 'Join', url: 'https://t.me/example', style: 'default' }],
        ],
      },
    ]),
    markRescheduling: jest.fn().mockResolvedValue(undefined),
    claimRescheduling: jest.fn().mockResolvedValue(1),
    claimChannelRescheduling: jest.fn().mockResolvedValue('token-1'),
    linksPost: jest.fn().mockResolvedValue(false),
    linkChannelReplacement: jest.fn().mockResolvedValue(undefined),
    saveReschedulingPlacements: jest
      .fn()
      .mockImplementation(async (_user, _id, _post, revision: number) => revision + 1),
    resumeSchedulingContext: jest.fn().mockResolvedValue({
      dto: payload,
      placements: [
        {
          telegramChannelId: 'channel-1',
          managedPostId: 'post-1',
          postGroupId: 'group-1',
        },
      ],
    }),
    replaceScheduled: jest
      .fn()
      .mockResolvedValue({ ...plan, status: 'SCHEDULED' }),
    replacePublicationPlacements: jest
      .fn()
      .mockResolvedValue({ ...plan, status: 'ACTIVE' }),
    replacePublicationChannelPlacement: jest
      .fn()
      .mockResolvedValue({ ...plan, status: 'SCHEDULED' }),
    unsentChanges: jest.fn().mockResolvedValue({ moves: [], edits: [] }),
    workspaceIdOf: jest.fn().mockResolvedValue('workspace-1'),
    unsentAdditions: jest.fn().mockResolvedValue([]),
    unsentRemovals: jest.fn().mockResolvedValue([]),
    claimedSnapshot: jest.fn().mockResolvedValue(null),
    preflightAddition: jest.fn().mockResolvedValue(undefined),
    claimAddition: jest
      .fn()
      .mockResolvedValue({ previousStatus: 'ACTIVE', revision: 7 }),
    releaseAddition: jest.fn().mockResolvedValue(undefined),
    updateCompleted: jest.fn().mockResolvedValue({ ...plan, status: 'ACTIVE' }),
  };
  // Posts that outlive their creating transaction, like rows in the database.
  const posts: string[] = [];
  const telegram = {
    verifyManagedPostTelegramId: jest.fn().mockResolvedValue({}),
    createManagedPost: jest.fn(
      async (
        _userId: string,
        _channelId: string,
        _dto: unknown,
        options: {
          onCreated?: (tx: object, postId: string) => Promise<void>;
        } = {},
      ) => {
        const id = `post-${posts.length + 1}`;
        await options.onCreated?.({}, id);
        posts.push(id);
        return { id };
      },
    ),
    scheduleManagedPost: jest.fn().mockResolvedValue({}),
    publishManagedPostNow: jest.fn().mockResolvedValue({}),
    deleteManagedPost: jest.fn().mockResolvedValue({}),
    managedPost: jest.fn().mockResolvedValue({
      workspaceId: 'workspace-1',
      status: 'DRAFT',
      telegramMessageIds: [],
      telegramScheduledMessageIds: [],
    }),
    updateManagedPost: jest.fn().mockResolvedValue({}),
  };
  const systemPostGroups = {
    ensureMutualPromotionGroup: jest
      .fn()
      .mockResolvedValueOnce({ id: 'group-1' })
      .mockResolvedValueOnce({ id: 'group-2' }),
  };
  const remoteDeletion = {
    deletePublishedManagedPosts: jest.fn(),
  };
  const moves = { request: jest.fn().mockResolvedValue({ state: 'PENDING' }) };
  return {
    service: new CrossPromotionPlanSchedulingService(
      plans as never,
      telegram as never,
      systemPostGroups as never,
      remoteDeletion as never,
      moves as never,
    ),
    moves,
    plans,
    telegram,
    systemPostGroups,
    remoteDeletion,
    posts,
  };
}

describe('CrossPromotionPlanSchedulingService', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-14T08:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('lets Nest resolve every dependency (none is a type-only import)', () => {
    const types = Reflect.getMetadata('design:paramtypes', CrossPromotionPlanSchedulingService) as unknown[];
    expect(types).toHaveLength(5);
    expect(types.every((type) => typeof type === 'function' && type !== Object)).toBe(true);
  });

  it('does not persist a new time while updating an existing Telegram publication', async () => {
    const { service, plans, telegram } = setup();
    const changedTime = {
      ...payload,
      publicationPost: {
        ...payload.publicationPost,
        publisherPlacements: payload.publicationPost.publisherPlacements.map(
          (placement) => ({
            ...placement,
            scheduledAt: '2026-09-15T12:00:00.000Z',
          }),
        ),
      },
    };

    await expect(
      service.updatePublicationInTelegram(
        'user-1',
        'plan-1',
        'legacy-publisher-publication',
        changedTime,
      ),
    ).rejects.toThrow('time cannot be changed in place');

    expect(plans.publicationScheduleForUpdate).toHaveBeenCalledWith(
      'user-1',
      'plan-1',
      'legacy-publisher-publication',
    );
    expect(telegram.updateManagedPost).not.toHaveBeenCalled();
  });

  it('reapplies unchanged content to repair remote Telegram formatting drift', async () => {
    const { service, telegram } = setup();

    await service.updatePublicationInTelegram(
      'user-1',
      'plan-1',
      'legacy-publisher-publication',
      payload,
    );

    expect(telegram.updateManagedPost).toHaveBeenCalledWith(
      'user-1',
      'old-channel',
      'old-post',
      expect.objectContaining({ text: payload.publicationPost.text }),
    );
  });

  it('updates the selected partner post in every one of its channels', async () => {
    const { service, plans, telegram } = setup();
    const progress = jest.fn();
    const changedPost = {
      ...payload,
      publicationPost: {
        ...payload.publicationPost,
        text: 'Revised partner promotion',
      },
    };
    plans.placementsForReschedule.mockResolvedValueOnce([
      {
        telegramChannelId: 'channel-1',
        managedPostId: 'post-1',
        publicationId: 'legacy-publisher-publication',
      },
      {
        telegramChannelId: 'channel-2',
        managedPostId: 'post-2',
        publicationId: 'legacy-publisher-publication',
      },
    ]);
    plans.managedPostsForPublicationUpdate.mockResolvedValueOnce([
      {
        id: 'post-1',
        telegramChannelId: 'channel-1',
        title: 'Partner post',
        text: 'Text',
        imageUrls: [],
        mediaItems: [],
        buttonRows: payload.publicationPost.buttonRows,
      },
      {
        id: 'post-2',
        telegramChannelId: 'channel-2',
        title: 'Partner post',
        text: 'Text',
        imageUrls: [],
        mediaItems: [],
        buttonRows: payload.publicationPost.buttonRows,
      },
    ]);

    await service.updatePublicationInTelegram(
      'user-1',
      'plan-1',
      'legacy-publisher-publication',
      changedPost,
      progress,
      new AbortController().signal,
    );

    expect(telegram.updateManagedPost).toHaveBeenCalledTimes(2);
    expect(telegram.updateManagedPost).toHaveBeenNthCalledWith(
      1,
      'user-1',
      'channel-1',
      'post-1',
      expect.objectContaining({ text: 'Revised partner promotion' }),
    );
    expect(telegram.updateManagedPost).toHaveBeenNthCalledWith(
      2,
      'user-1',
      'channel-2',
      'post-2',
      expect.objectContaining({ text: 'Revised partner promotion' }),
    );
    expect(plans.replacePublicationPlacements).toHaveBeenCalledWith(
      'user-1',
      'plan-1',
      'legacy-publisher-publication',
      changedPost,
      expect.any(Array),
    );
    expect(progress).toHaveBeenLastCalledWith(
      expect.objectContaining({
        phase: 'SAVING',
        message: 'Partner post updated',
        success: true,
      }),
      4,
      4,
    );
  });

  it('fails before editing any channel when a linked managed post is missing', async () => {
    const { service, plans, telegram } = setup();
    plans.placementsForReschedule.mockResolvedValueOnce([
      {
        telegramChannelId: 'channel-1',
        managedPostId: 'post-1',
        publicationId: 'legacy-publisher-publication',
      },
      {
        telegramChannelId: 'channel-2',
        managedPostId: 'deleted-post',
        publicationId: 'legacy-publisher-publication',
      },
    ]);
    plans.managedPostsForPublicationUpdate.mockResolvedValueOnce([
      {
        id: 'post-1',
        telegramChannelId: 'channel-1',
        title: 'Partner post',
        text: 'Text',
        imageUrls: [],
        mediaItems: [],
        buttonRows: payload.publicationPost.buttonRows,
      },
    ]);

    await expect(
      service.updatePublicationInTelegram(
        'user-1',
        'plan-1',
        'legacy-publisher-publication',
        {
          ...payload,
          publicationPost: { ...payload.publicationPost, text: 'Revised copy' },
        },
      ),
    ).rejects.toThrow('managed post is missing for channel-2');

    expect(telegram.updateManagedPost).not.toHaveBeenCalled();
    expect(plans.replacePublicationPlacements).not.toHaveBeenCalled();
  });

  it('updates and saves a reimported Telegram post when the original local id was lost', async () => {
    const { service, plans, telegram } = setup();
    plans.placementsForReschedule.mockResolvedValueOnce([
      {
        telegramChannelId: 'channel-2',
        managedPostId: 'deleted-local-post',
        publicationId: 'legacy-publisher-publication',
      },
    ]);
    plans.publicationScheduleForUpdate.mockResolvedValueOnce([
      {
        telegramChannelId: 'channel-2',
        scheduledAt: '2026-09-15T09:00:00.000Z',
      },
    ]);
    plans.managedPostsForPublicationUpdate.mockResolvedValueOnce([
      {
        id: 'reimported-live-post',
        linkedManagedPostId: 'deleted-local-post',
        telegramChannelId: 'channel-2',
        title: 'Partner post',
        text: 'Original Telegram text',
        imageUrls: [],
        mediaItems: [],
        buttonRows: payload.publicationPost.buttonRows,
      },
    ]);
    const changedPost = {
      ...payload,
      publicationPost: {
        ...payload.publicationPost,
        text: 'Corrected copy',
        publisherPlacements: [payload.publicationPost.publisherPlacements[1]],
      },
    };

    await service.updatePublicationInTelegram(
      'user-1',
      'plan-1',
      'legacy-publisher-publication',
      changedPost,
    );

    expect(telegram.updateManagedPost).toHaveBeenCalledWith(
      'user-1',
      'channel-2',
      'reimported-live-post',
      expect.objectContaining({ text: 'Corrected copy' }),
    );
    expect(plans.replacePublicationPlacements).toHaveBeenCalledWith(
      'user-1',
      'plan-1',
      'legacy-publisher-publication',
      changedPost,
      [
        expect.objectContaining({
          telegramChannelId: 'channel-2',
          managedPostId: 'reimported-live-post',
        }),
      ],
    );
  });

  it('reschedules only the requested channel placement', async () => {
    const { service, plans, telegram } = setup();
    plans.placementsForReschedule.mockResolvedValueOnce([
      {
        telegramChannelId: 'channel-2',
        managedPostId: 'post-2',
        postGroupId: 'group-2',
        publicationId: 'legacy-publisher-publication',
      },
      {
        telegramChannelId: 'channel-1',
        managedPostId: 'post-1',
        postGroupId: 'group-1',
        publicationId: 'legacy-publisher-publication',
      },
    ]);
    const rescheduled = {
      ...payload,
      publicationPost: {
        ...payload.publicationPost,
        publisherPlacements: payload.publicationPost.publisherPlacements.map(
          (placement) =>
            placement.telegramChannelId === 'channel-2'
              ? { ...placement, scheduledAt: '2026-09-15T12:00:00.000Z' }
              : placement,
        ),
      },
    };

    await service.updatePublicationChannelSchedule(
      'user-1',
      'plan-1',
      'legacy-publisher-publication',
      'channel-2',
      rescheduled,
    );

    expect(telegram.scheduleManagedPost).toHaveBeenCalledWith(
      'user-1',
      'channel-2',
      'post-2',
      { scheduledAt: '2026-09-15T12:00:00.000Z' },
    );
    expect(plans.replacePublicationChannelPlacement).toHaveBeenCalledWith(
      'user-1',
      'plan-1',
      'legacy-publisher-publication',
      'channel-2',
      rescheduled,
      expect.objectContaining({ managedPostId: 'post-2' }),
      'SCHEDULED',
      'token-1',
    );
  });

  describe.each([
    'updatePublicationChannelSchedule',
    'replacePublicationChannelSchedule',
  ] as const)('%s', (method) => {
    const placement = {
      telegramChannelId: 'channel-1',
      managedPostId: 'old-post',
      postGroupId: 'old-group',
      publicationId: 'legacy-publisher-publication',
    };
    const start = () => {
      const context = setup();
      context.plans.placementsForReschedule.mockResolvedValue([placement]);
      context.remoteDeletion.deletePublishedManagedPosts.mockResolvedValue({
        failed: 0,
        results: [],
      });
      const run = (dto = payload) =>
        context.service[method](
          'user-1',
          'plan-1',
          placement.publicationId,
          'channel-1',
          dto,
        );
      return { ...context, run };
    };

    it.each(['2026-09-14T07:59:59.000Z', '2026-09-14T08:00:00.000Z', 'invalid'])(
      'leaves the post and the plan alone when the new time is %s',
      async (scheduledAt) => {
        const { run, plans, telegram, remoteDeletion } = start();
        const [first] = payload.publicationPost.publisherPlacements;

        await expect(
          run({
            ...payload,
            publicationPost: {
              ...payload.publicationPost,
              publisherPlacements: [{ ...first, scheduledAt }],
            },
          }),
        ).rejects.toThrow('must be scheduled in the future');

        expect(plans.claimChannelRescheduling).not.toHaveBeenCalled();
        expect(plans.markRescheduling).not.toHaveBeenCalled();
        expect(
          remoteDeletion.deletePublishedManagedPosts,
        ).not.toHaveBeenCalled();
        expect(telegram.deleteManagedPost).not.toHaveBeenCalled();
        expect(telegram.scheduleManagedPost).not.toHaveBeenCalled();
      },
    );

    it('ends with its own claim, whether it works or fails', async () => {
      const { run, plans, telegram } = start();
      await run();
      expect(
        plans.replacePublicationChannelPlacement.mock.calls[0].at(-1),
      ).toBe('token-1');

      telegram.scheduleManagedPost.mockRejectedValueOnce(new Error('refused'));
      await expect(run()).rejects.toThrow('refused');
      expect(plans.markRescheduling).toHaveBeenCalledWith(
        'user-1',
        'plan-1',
        'refused',
        { token: 'token-1' },
      );
    });
  });

  it.each([
    // [name, write that fails, taken over, still linked, expected removals]
    ['removes the new post when the plan was taken before the link', 1, true, false, ['old-post', 'post-1']],
    ['leaves a linked post to the new owner of the plan', 2, true, true, ['old-post']],
    ['removes the new post when the plan is gone at the end', 2, true, false, ['old-post', 'post-1']],
    ['keeps the new post when only the answer was lost', 2, false, true, ['old-post']],
  ] as const)('%s', async (_name, failing, taken, linked, removals) => {
    const { service, plans, telegram, remoteDeletion } = setup();
    plans.placementsForReschedule.mockResolvedValue([
      {
        telegramChannelId: 'channel-1',
        managedPostId: 'old-post',
        postGroupId: 'old-group',
        publicationId: 'legacy-publisher-publication',
      },
    ]);
    remoteDeletion.deletePublishedManagedPosts.mockResolvedValue({
      failed: 0,
      results: [],
    });
    const error = taken
      ? saveRefusal('CROSS_PROMOTION_PLAN_CHANGED')
      : new Error('connection lost');
    const write =
      failing === 1
        ? plans.linkChannelReplacement
        : plans.replacePublicationChannelPlacement;
    write.mockRejectedValueOnce(error);
    plans.linksPost.mockResolvedValue(linked);

    await expect(
      service.replacePublicationChannelSchedule(
        'user-1',
        'plan-1',
        'legacy-publisher-publication',
        'channel-1',
        payload,
      ),
    ).rejects.toBe(error);

    const removed = telegram.deleteManagedPost.mock.calls.map(
      ([, , postId]: unknown[]) => postId,
    );
    expect(removed).toEqual(removals);
    // Telegram never gets a post that the plan does not link yet.
    expect(telegram.scheduleManagedPost).toHaveBeenCalledTimes(failing - 1);
  });

  it('refuses to replace a post when the new time may pass before the old one is removed', async () => {
    const { service, plans, telegram, remoteDeletion } = setup();
    plans.placementsForReschedule.mockResolvedValue([
      {
        telegramChannelId: 'channel-1',
        managedPostId: 'old-post',
        postGroupId: 'old-group',
        publicationId: 'legacy-publisher-publication',
      },
    ]);
    const [first] = payload.publicationPost.publisherPlacements;

    await expect(
      service.replacePublicationChannelSchedule(
        'user-1',
        'plan-1',
        'legacy-publisher-publication',
        'channel-1',
        {
          ...payload,
          publicationPost: {
            ...payload.publicationPost,
            publisherPlacements: [
              { ...first, scheduledAt: '2026-09-14T08:00:30.000Z' },
            ],
          },
        },
      ),
    ).rejects.toMatchObject({
      response: { code: 'TELEGRAM_POST_SCHEDULE_IN_PAST' },
    });

    expect(plans.claimChannelRescheduling).not.toHaveBeenCalled();
    expect(remoteDeletion.deletePublishedManagedPosts).not.toHaveBeenCalled();
    expect(telegram.deleteManagedPost).not.toHaveBeenCalled();
  });

  it('reconciles an overdue native post before deleting the promotion', async () => {
    const { service, plans, telegram, remoteDeletion } = setup();
    plans.removalContext.mockResolvedValue({
      workspaceId: 'workspace-1',
      remotePostIds: ['post-1'],
      overdueNativePosts: [{ id: 'post-1', telegramChannelId: 'channel-1' }],
    });
    remoteDeletion.deletePublishedManagedPosts.mockResolvedValue({ failed: 0 });
    await service.remove('user-1', 'plan-1');
    expect(telegram.verifyManagedPostTelegramId).toHaveBeenCalledWith(
      'user-1', 'channel-1', 'post-1', true,
    );
    expect(
      telegram.verifyManagedPostTelegramId.mock.invocationCallOrder[0],
    ).toBeLessThan(remoteDeletion.deletePublishedManagedPosts.mock.invocationCallOrder[0]);
    expect(plans.remove).toHaveBeenCalled();
  });

  it('keeps the promotion when Telegram cannot be read during reconciliation', async () => {
    const { service, plans, telegram, remoteDeletion } = setup();
    plans.removalContext.mockResolvedValue({
      workspaceId: 'workspace-1',
      remotePostIds: ['post-1'],
      overdueNativePosts: [{ id: 'post-1', telegramChannelId: 'channel-1' }],
    });
    telegram.verifyManagedPostTelegramId.mockRejectedValue(
      new Error('unavailable'),
    );
    await expect(service.remove('user-1', 'plan-1')).rejects.toMatchObject({
      status: 409,
    });
    expect(remoteDeletion.deletePublishedManagedPosts).not.toHaveBeenCalled();
    expect(plans.remove).not.toHaveBeenCalled();
  });

  it('drops the cancelled, never published record when publishing now instead', async () => {
    const { service, plans, telegram, remoteDeletion } = setup();
    plans.removalContext.mockResolvedValue({
      workspaceId: 'workspace-1',
      remotePostIds: ['old-post'],
      cancelledPostIds: ['old-post'],
    });
    remoteDeletion.deletePublishedManagedPosts.mockResolvedValue({ failed: 0 });
    telegram.deleteManagedPost.mockRejectedValueOnce(new Error('stop here'));

    await expect(
      service.replacePublicationAndPublishNow(
        'user-1',
        'plan-1',
        'legacy-publisher-publication',
        {
          ...payload,
          publicationPost: {
            ...payload.publicationPost,
            publisherPublications: [
              {
                id: 'legacy-publisher-publication',
                post: payload.publicationPost,
                placements: [],
              },
            ],
          },
        } as never,
        jest.fn(),
        new AbortController().signal,
      ),
    ).rejects.toThrow('stop here');
    expect(telegram.deleteManagedPost).toHaveBeenCalledWith(
      'user-1',
      'old-channel',
      'old-post',
    );
  });

  it('keeps the placement when Telegram cannot confirm exact cancellation', async () => {
    const { service, plans, remoteDeletion } = setup();
    plans.removalContext.mockResolvedValue({ workspaceId: 'workspace-1', remotePostIds: ['post-1'] });
    remoteDeletion.deletePublishedManagedPosts.mockResolvedValue({ failed: 1 });

    await expect(service.remove('user-1', 'plan-1')).rejects.toMatchObject({ status: 409 });
    expect(remoteDeletion.deletePublishedManagedPosts).toHaveBeenCalledWith({
      workspaceId: 'workspace-1', managedPostIds: ['post-1'], exactNativeSchedules: true,
    });
    expect(plans.remove).not.toHaveBeenCalled();
  });

  describe('addPlacements: a partner post added to a plan that already started', () => {
    const post = { title: 'Partner post', text: 'Text', imageUrls: [], buttonRows: [] };
    const slot = (telegramChannelId: string, scheduledAt: string) => ({
      telegramChannelId,
      scheduledAt,
    });
    const started = {
      ...payload,
      publisherChannelIds: ['channel-1'],
      scheduledAt: '2026-09-10T08:00:00.000Z',
      publicationPost: {
        ...payload.publicationPost,
        publisherPublications: [
          { id: 'first', post, placements: [slot('channel-1', '2026-09-10T08:00:00.000Z')] },
          { id: 'second', post, placements: [slot('channel-1', '2026-09-15T08:00:00.000Z')] },
          { id: 'third', post, placements: [slot('channel-1', '2026-09-16T08:00:00.000Z')] },
        ],
      },
    };
    const addedThird = {
      publicationId: 'third',
      placement: slot('channel-1', '2026-09-16T08:00:00.000Z'),
    };

    it('refuses an unsafe mixed save before creating any Telegram post', async () => {
      const { service, plans, telegram } = setup();
      plans.unsentAdditions.mockResolvedValue([addedThird]);
      plans.preflightAddition.mockRejectedValueOnce(new Error('unsafe change'));

      await expect(
        service.addPlacements('user-1', 'plan-1', started),
      ).rejects.toThrow('unsafe change');
      expect(telegram.createManagedPost).not.toHaveBeenCalled();
      expect(telegram.scheduleManagedPost).not.toHaveBeenCalled();
      expect(plans.releaseAddition).toHaveBeenCalled();
    });

    it('schedules only the new slot in Telegram, then records it in the plan', async () => {
      const { service, plans, telegram } = setup();
      plans.unsentAdditions.mockResolvedValue([addedThird]);

      await service.addPlacements('user-1', 'plan-1', started);

      expect(telegram.createManagedPost).toHaveBeenCalledTimes(1);
      expect(telegram.scheduleManagedPost).toHaveBeenCalledTimes(1);
      expect(telegram.scheduleManagedPost).toHaveBeenCalledWith(
        'user-1',
        'channel-1',
        'post-1',
        { scheduledAt: '2026-09-16T08:00:00.000Z' },
      );
      expect(plans.updateCompleted).toHaveBeenCalledWith(
        'user-1',
        'plan-1',
        started,
        {
          links: [expect.objectContaining({ managedPostId: 'post-1', publicationId: 'third' })],
          claim: { previousStatus: 'ACTIVE', revision: 7 },
        },
      );
      expect(telegram.deleteManagedPost).not.toHaveBeenCalled();
    });

    describe('removing future slots', () => {
      const stored = {
        publicationPost: {
          ...started.publicationPost,
          publisherPublications: [
            ...started.publicationPost.publisherPublications.slice(0, 2),
            {
              id: 'third',
              post,
              placements: [
                slot('channel-1', '2099-09-16T08:00:00.000Z'),
                slot('channel-2', '2099-09-16T08:00:00.000Z'),
              ],
            },
          ],
        },
        placementPostIds: [
          { publicationId: 'third', telegramChannelId: 'channel-1', managedPostId: 'p1' },
          { publicationId: 'third', telegramChannelId: 'channel-2', managedPostId: 'p2' },
        ],
      };
      const withoutThird = {
        ...started,
        publicationPost: {
          ...started.publicationPost,
          publisherPublications: started.publicationPost.publisherPublications.slice(0, 2),
        },
      };
      const removal = (managedPostId: string, telegramChannelId: string) => ({
        publicationId: 'third',
        telegramChannelId,
        managedPostId,
      });
      const arrange = () => {
        const ctx = setup();
        ctx.plans.unsentRemovals.mockResolvedValue([removal('p1', 'channel-1'), removal('p2', 'channel-2')]);
        ctx.plans.claimedSnapshot.mockResolvedValue(stored);
        return ctx;
      };
      const savedPublications = (plans: ReturnType<typeof setup>['plans']) =>
        plans.updateCompleted.mock.calls[0][2].publicationPost.publisherPublications as Array<{
          id: string;
          placements: Array<{ telegramChannelId: string }>;
        }>;

      it('deletes each removed post in Telegram, then drops the slots from the plan', async () => {
        const { service, plans, telegram } = arrange();

        const result = await service.addPlacements('user-1', 'plan-1', withoutThird);

        expect(telegram.deleteManagedPost).toHaveBeenCalledWith('user-1', 'channel-1', 'p1', { onlyUnpublished: true });
        expect(telegram.deleteManagedPost).toHaveBeenCalledWith('user-1', 'channel-2', 'p2', { onlyUnpublished: true });
        expect(savedPublications(plans).map(({ id }) => id)).toEqual(['first', 'second']);
        expect(result).toMatchObject({ saveReport: { removed: [{ managedPostId: 'p1' }, { managedPostId: 'p2' }], failed: [] } });
      });

      it('keeps in the plan the slot whose Telegram deletion failed, and reports it', async () => {
        const { service, plans, telegram } = arrange();
        telegram.deleteManagedPost.mockRejectedValueOnce(new Error('Telegram unavailable'));

        const result = await service.addPlacements('user-1', 'plan-1', withoutThird);

        const third = savedPublications(plans).find(({ id }) => id === 'third');
        expect(third?.placements.map((item) => item.telegramChannelId)).toEqual(['channel-1']);
        expect(result).toMatchObject({
          saveReport: { removed: [{ managedPostId: 'p2' }], failed: [{ managedPostId: 'p1', error: 'Telegram did not confirm the deletion' }] },
        });
      });

      it('never puts a raw Telegram error text into the report', async () => {
        const { service, telegram } = arrange();
        telegram.deleteManagedPost.mockRejectedValue(new Error('session=SECRET'));

        const result = await service.addPlacements('user-1', 'plan-1', withoutThird);

        expect(JSON.stringify(result)).not.toContain('SECRET');
      });

      it('stops deleting once the claim was taken over, and keeps those slots', async () => {
        const { service, plans, telegram } = arrange();
        plans.claimedSnapshot.mockResolvedValueOnce(stored).mockResolvedValue(null);

        const result = await service.addPlacements('user-1', 'plan-1', withoutThird);

        expect(telegram.deleteManagedPost).not.toHaveBeenCalled();
        expect(result).toMatchObject({ saveReport: { removed: [], failed: [{ managedPostId: 'p1' }, { managedPostId: 'p2' }] } });
      });

      it('treats a post that is already gone as removed, so a retry finishes the job', async () => {
        const { service, plans, telegram } = arrange();
        telegram.deleteManagedPost.mockRejectedValue(new NotFoundException());

        await service.addPlacements('user-1', 'plan-1', withoutThird);

        expect(savedPublications(plans).map(({ id }) => id)).toEqual(['first', 'second']);
      });

      it('deletes nothing when another change in the same save is unsafe', async () => {
        const { service, plans, telegram } = arrange();
        plans.preflightAddition.mockRejectedValueOnce(new Error('unsafe change'));

        await expect(service.addPlacements('user-1', 'plan-1', withoutThird)).rejects.toThrow('unsafe change');

        expect(telegram.deleteManagedPost).not.toHaveBeenCalled();
        expect(plans.releaseAddition).toHaveBeenCalled();
      });
    });

    describe('moving and editing future slots', () => {
      const future = '2099-09-16T08:00:00.000Z';
      const later = '2099-09-17T08:00:00.000Z';
      const stored = {
        publicationPost: {
          ...started.publicationPost,
          publisherPublications: [
            { id: 'third', post, placements: [slot('channel-1', future), slot('channel-2', future)] },
          ],
        },
        placementPostIds: [
          { publicationId: 'third', telegramChannelId: 'channel-1', managedPostId: 'p1' },
          { publicationId: 'third', telegramChannelId: 'channel-2', managedPostId: 'p2' },
        ],
      };
      const form = (changedPost: typeof post, at: string) => ({
        ...started,
        publicationPost: {
          ...started.publicationPost,
          publisherPublications: [
            { id: 'third', post: changedPost, placements: [slot('channel-1', at), slot('channel-2', at)] },
          ],
        },
      });
      const ref = (c: string, p: string) => ({ publicationId: 'third', telegramChannelId: c, managedPostId: p });
      const arrange = (moves: unknown[], edits: unknown[]) => {
        const ctx = setup();
        ctx.plans.unsentChanges.mockResolvedValue({ moves, edits });
        ctx.plans.claimedSnapshot.mockResolvedValue(stored);
        return ctx;
      };
      const saved = (plans: ReturnType<typeof setup>['plans']) =>
        plans.updateCompleted.mock.calls[0][2].publicationPost.publisherPublications[0];

      it('moves and edits through Telegram, then records both and reports each channel', async () => {
        const { service, plans, telegram, moves } = arrange(
          [
            { ...ref('channel-1', 'p1'), from: new Date(future), to: new Date(later) },
            { ...ref('channel-2', 'p2'), from: new Date(future), to: new Date(later) },
          ],
          [ref('channel-1', 'p1'), ref('channel-2', 'p2')],
        );

        const result = await service.addPlacements('user-1', 'plan-1', form({ ...post, text: 'New' }, later));

        expect(moves.request).toHaveBeenCalledWith({
          workspaceId: 'workspace-1', postId: 'p1', from: new Date(future), to: new Date(later),
        });
        expect(telegram.updateManagedPost).toHaveBeenCalledTimes(2);
        expect(saved(plans).post.text).toBe('New');
        expect(saved(plans).placements.map((item: { scheduledAt: string }) => item.scheduledAt)).toEqual([later, later]);
        expect(plans.updateCompleted.mock.calls[0][3].applied).toEqual(
          new Set(['third:channel-1', 'third:channel-2']),
        );
        expect(result).toMatchObject({ saveReport: { moved: [{}, {}], edited: [{}, {}], failed: [] } });
      });

      it('keeps the stored time of a channel Telegram refused to move, and the stored text after a failed edit', async () => {
        const { service, plans, telegram, moves } = arrange(
          [
            { ...ref('channel-1', 'p1'), from: new Date(future), to: new Date(later) },
            { ...ref('channel-2', 'p2'), from: new Date(future), to: new Date(later) },
          ],
          [ref('channel-1', 'p1'), ref('channel-2', 'p2')],
        );
        moves.request.mockRejectedValueOnce(new Error('session=SECRET'));
        telegram.updateManagedPost.mockRejectedValueOnce(new Error('down'));

        const result = await service.addPlacements('user-1', 'plan-1', form({ ...post, text: 'New' }, later));

        expect(saved(plans).placements.map((item: { scheduledAt: string }) => item.scheduledAt)).toEqual([future, later]);
        expect(saved(plans).post.text).toBe('Text');
        expect(plans.updateCompleted.mock.calls[0][3].applied).toEqual(new Set(['third:channel-2']));
        expect(result).toMatchObject({
          saveReport: { failed: [{ action: 'move', managedPostId: 'p1' }, { action: 'edit', managedPostId: 'p1' }] },
        });
        expect(JSON.stringify(result)).not.toContain('SECRET');
      });

      it('changes nothing in Telegram when another change of the save is unsafe', async () => {
        const { service, plans, telegram, moves } = arrange(
          [{ ...ref('channel-1', 'p1'), from: new Date(future), to: new Date(later) }],
          [ref('channel-1', 'p1')],
        );
        plans.preflightAddition.mockRejectedValueOnce(new Error('unsafe change'));

        await expect(service.addPlacements('user-1', 'plan-1', form(post, later))).rejects.toThrow('unsafe change');

        expect(moves.request).not.toHaveBeenCalled();
        expect(telegram.updateManagedPost).not.toHaveBeenCalled();
      });
    });

    it('asks for the scheduling permission only when it schedules a post', async () => {
      const { service, plans } = setup();
      const authorize = jest.fn().mockResolvedValue(undefined);

      await service.addPlacements('user-1', 'plan-1', started, authorize);
      expect(authorize).not.toHaveBeenCalled();

      plans.unsentAdditions.mockResolvedValue([addedThird]);
      await service.addPlacements('user-1', 'plan-1', started, authorize);
      expect(authorize).toHaveBeenCalledTimes(1);

      authorize.mockRejectedValueOnce(new Error('forbidden'));
      await expect(
        service.addPlacements('user-1', 'plan-1', started, authorize),
      ).rejects.toThrow('forbidden');
      expect(plans.claimAddition).toHaveBeenCalledTimes(1);
    });

    it('saves a plan with no new future slot without touching Telegram', async () => {
      const { service, plans, telegram } = setup();

      await service.addPlacements('user-1', 'plan-1', started);

      expect(telegram.createManagedPost).not.toHaveBeenCalled();
      expect(telegram.scheduleManagedPost).not.toHaveBeenCalled();
      expect(plans.claimAddition).not.toHaveBeenCalled();
      expect(plans.updateCompleted).toHaveBeenCalledWith('user-1', 'plan-1', started);
    });

    it('refuses a repeated request while the first one holds the plan, so only one post is created', async () => {
      const { service, plans, telegram } = setup();
      plans.unsentAdditions.mockResolvedValue([addedThird]);
      plans.claimAddition
        .mockResolvedValueOnce({ previousStatus: 'ACTIVE', revision: 7 })
        .mockRejectedValueOnce(saveRefusal('CROSS_PROMOTION_PLAN_HELD'));

      const results = await Promise.allSettled([
        service.addPlacements('user-1', 'plan-1', started),
        service.addPlacements('user-1', 'plan-1', started),
      ]);

      expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
      expect(results[1]).toMatchObject({
        reason: { response: { code: 'CROSS_PROMOTION_PLAN_HELD', message: expect.not.stringContaining('Prisma') } },
      });
      expect(telegram.createManagedPost).toHaveBeenCalledTimes(1);
      expect(telegram.scheduleManagedPost).toHaveBeenCalledTimes(1);
      expect(telegram.deleteManagedPost).not.toHaveBeenCalled();
    });

    it('creates nothing when the slot was stored by a request that finished first', async () => {
      const { service, plans, telegram } = setup();
      // The pre-check still sees the slot as new; under the claim it is stored.
      plans.unsentAdditions
        .mockResolvedValueOnce([addedThird])
        .mockResolvedValueOnce([]);

      await service.addPlacements('user-1', 'plan-1', started);

      expect(telegram.createManagedPost).not.toHaveBeenCalled();
      expect(plans.updateCompleted).toHaveBeenCalledWith('user-1', 'plan-1', started, {
        links: [],
        claim: { previousStatus: 'ACTIVE', revision: 7 },
      });
    });

    it('gives the plan back after a failure', async () => {
      const { service, plans, telegram } = setup();
      plans.unsentAdditions.mockResolvedValue([addedThird]);
      telegram.scheduleManagedPost.mockRejectedValueOnce(new Error('Telegram refused'));

      await expect(service.addPlacements('user-1', 'plan-1', started)).rejects.toThrow();

      expect(plans.releaseAddition).toHaveBeenCalledWith('user-1', 'plan-1', {
        previousStatus: 'ACTIVE',
        revision: 7,
      });
    });

    it('removes the new post when Telegram cannot schedule it', async () => {
      const { service, plans, telegram } = setup();
      plans.unsentAdditions.mockResolvedValue([addedThird]);
      telegram.scheduleManagedPost.mockRejectedValueOnce(new Error('Telegram refused'));

      await expect(service.addPlacements('user-1', 'plan-1', started)).rejects.toThrow('Telegram refused');

      expect(plans.updateCompleted).not.toHaveBeenCalled();
      expect(telegram.deleteManagedPost).toHaveBeenCalledWith(
        'user-1', 'channel-1', 'post-1', { rollback: true },
      );
    });

    it('does not expose a database failure returned while scheduling a new slot', async () => {
      const { service, plans, telegram } = setup();
      plans.unsentAdditions.mockResolvedValue([addedThird]);
      telegram.scheduleManagedPost.mockRejectedValueOnce(new BadRequestException({
        code: 'TELEGRAM_POST_PUBLISH_FAILED',
        message: 'prisma.telegramManagedPostScheduleAdmission.deleteMany(): Transaction not found',
      }));

      await expect(service.addPlacements('user-1', 'plan-1', started)).rejects.toMatchObject({
        response: {
          code: 'TELEGRAM_POST_PUBLISH_FAILED',
          message: 'Telegram could not schedule this post. Check its status before trying again.',
        },
      });
    });

    it('removes the new post when the plan refuses to record it', async () => {
      const { service, plans, telegram } = setup();
      plans.unsentAdditions.mockResolvedValue([addedThird]);
      plans.updateCompleted.mockRejectedValueOnce(new Error('changed meanwhile'));

      await expect(service.addPlacements('user-1', 'plan-1', started)).rejects.toThrow('changed meanwhile');

      expect(telegram.deleteManagedPost).toHaveBeenCalledWith(
        'user-1', 'channel-1', 'post-1', { rollback: true },
      );
    });
  });
});
