import { CrossPromotionPlanSchedulingService } from './cross-promotion-plan-scheduling.service';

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
    claimRescheduling: jest.fn().mockResolvedValue(undefined),
    appendReschedulingPlacement: jest.fn().mockResolvedValue(undefined),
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
  };
  const telegram = {
    createManagedPost: jest
      .fn()
      .mockResolvedValueOnce({ id: 'post-1' })
      .mockResolvedValueOnce({ id: 'post-2' }),
    scheduleManagedPost: jest.fn().mockResolvedValue({}),
    publishManagedPostNow: jest.fn().mockResolvedValue({}),
    deleteManagedPost: jest.fn().mockResolvedValue({}),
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
  const directDrafts = { forPlan: jest.fn().mockResolvedValue(null) };
  return {
    service: new CrossPromotionPlanSchedulingService(
      plans as never,
      telegram as never,
      systemPostGroups as never,
      remoteDeletion as never,
      directDrafts as never,
    ),
    plans,
    telegram,
    systemPostGroups,
    remoteDeletion,
    directDrafts,
  };
}

describe('CrossPromotionPlanSchedulingService', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-14T08:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('resumes a saved but unscheduled post without creating a duplicate', async () => {
    const { service, plans, telegram } = setup();
    plans.resumeSchedulingContext.mockResolvedValueOnce({
      dto: payload,
      placements: [
        {
          telegramChannelId: 'channel-1',
          managedPostId: 'existing-draft',
          postGroupId: 'group-1',
        },
      ],
      pendingPostIds: new Set(['existing-draft']),
    });
    await service.resume(
      'user',
      'plan-1',
      jest.fn(),
      new AbortController().signal,
    );
    expect(telegram.createManagedPost).toHaveBeenCalledTimes(1);
    expect(telegram.scheduleManagedPost).toHaveBeenCalledWith(
      'user',
      'channel-1',
      'existing-draft',
      {
        scheduledAt: payload.publicationPost.publisherPlacements[0].scheduledAt,
      },
    );
  });

  it('persists a plan before scheduling and checkpoints every scheduled channel', async () => {
    const { service, plans, telegram, systemPostGroups } = setup();
    const progress = jest.fn();

    await service.createAndSchedule(
      'user-1',
      payload,
      progress,
      new AbortController().signal,
    );

    expect(telegram.scheduleManagedPost).toHaveBeenNthCalledWith(
      2,
      'user-1',
      'channel-2',
      'post-2',
      { scheduledAt: '2026-09-15T09:00:00.000Z' },
    );
    expect(systemPostGroups.ensureMutualPromotionGroup).toHaveBeenNthCalledWith(
      1,
      'user-1',
      'channel-1',
    );
    expect(telegram.createManagedPost).toHaveBeenNthCalledWith(
      1,
      'user-1',
      'channel-1',
      {
        title: 'Partner post',
        text: 'Text',
        imageUrls: [],
        mediaItems: [],
        buttonRows: [
          [
            {
              text: 'Join',
              url: 'https://t.me/example',
              style: 'default',
            },
          ],
        ],
        deleteAfterHours: 48,
      },
      { groupId: 'group-1' },
    );
    expect(plans.create.mock.invocationCallOrder[0]).toBeLessThan(
      telegram.createManagedPost.mock.invocationCallOrder[0],
    );
    expect(plans.savePlacements).toHaveBeenCalledWith('user-1', 'plan-1', {
      placements: [
        {
          telegramChannelId: 'channel-1',
          managedPostId: 'post-1',
          postGroupId: 'group-1',
        },
        {
          telegramChannelId: 'channel-2',
          managedPostId: 'post-2',
          postGroupId: 'group-2',
        },
      ],
      lastError: null,
    });
    expect(progress).toHaveBeenCalledWith(
      expect.objectContaining({ phase: 'SCHEDULING', success: true }),
      2,
      4,
    );
  });

  it('schedules several partner posts in one channel at their individual slots', async () => {
    const { service, telegram } = setup();
    const multiPostPayload = {
      ...payload,
      publisherChannelIds: ['channel-1'],
      publicationPost: {
        ...payload.publicationPost,
        publisherPublications: [
          {
            id: 'partner-post-1',
            post: {
              title: 'First',
              text: 'First partner promo',
              imageUrls: [],
              buttonRows: [],
            },
            placements: [
              {
                telegramChannelId: 'channel-1',
                scheduledAt: '2026-09-15T08:00:00.000Z',
              },
            ],
          },
          {
            id: 'partner-post-2',
            post: {
              title: 'Second',
              text: 'Second partner promo',
              imageUrls: [],
              buttonRows: [],
            },
            placements: [
              {
                telegramChannelId: 'channel-1',
                scheduledAt: '2026-09-15T12:00:00.000Z',
              },
            ],
          },
        ],
      },
    };

    await service.createAndSchedule(
      'user-1',
      multiPostPayload,
      jest.fn(),
      new AbortController().signal,
    );

    expect(telegram.createManagedPost).toHaveBeenNthCalledWith(
      2,
      'user-1',
      'channel-1',
      expect.objectContaining({
        title: 'Second',
        text: 'Second partner promo',
      }),
      expect.any(Object),
    );
    expect(telegram.scheduleManagedPost).toHaveBeenNthCalledWith(
      2,
      'user-1',
      'channel-1',
      'post-2',
      { scheduledAt: '2026-09-15T12:00:00.000Z' },
    );
  });

  it('rejects duplicate publisher identity before creating a Direct VP plan', async () => {
    const { service, plans, telegram } = setup();
    const placement = payload.publicationPost.publisherPlacements[0];
    const publication = {
      id: 'one-publication',
      post: payload.publicationPost,
      placements: [placement],
    };
    const submit = (publisherPublications: (typeof publication)[]) =>
      service.createAndSchedule(
        'user-1',
        {
          ...payload,
          publicationPost: {
            ...payload.publicationPost,
            publisherPublications,
          },
        },
        jest.fn(),
        new AbortController().signal,
      );

    await expect(
      submit([
        publication,
        {
          ...publication,
          placements: [payload.publicationPost.publisherPlacements[1]],
        },
      ]),
    ).rejects.toThrow('Publisher publication IDs must be unique');
    await expect(
      submit([
        {
          ...publication,
          placements: [
            placement,
            { ...placement, scheduledAt: payload.scheduledAt },
          ],
        },
      ]),
    ).rejects.toThrow('A publication can have only one placement per channel');
    expect(plans.create).not.toHaveBeenCalled();
    expect(telegram.createManagedPost).not.toHaveBeenCalled();
    expect(telegram.scheduleManagedPost).not.toHaveBeenCalled();
  });

  it('binds the Direct VP draft in the post transaction before scheduling', async () => {
    const { service, plans, telegram, directDrafts } = setup();
    const transaction = {};
    const attach = jest.fn().mockResolvedValue(undefined);
    const beforeSchedule = jest.fn().mockResolvedValue(undefined);
    const finish = jest
      .fn()
      .mockResolvedValue({ id: 'plan-1', status: 'SCHEDULED' });
    directDrafts.forPlan.mockResolvedValue({ attach, beforeSchedule, finish });
    telegram.createManagedPost.mockReset().mockImplementation(
      async (
        _userId: string,
        channelId: string,
        _draft: unknown,
        options: {
          onCreated: (tx: object, postId: string) => Promise<void>;
        },
      ) => {
        const id = `post-${channelId}`;
        await options.onCreated(transaction, id);
        return { id };
      },
    );
    telegram.scheduleManagedPost.mockImplementation(
      async (
        _actor: string,
        _channel: string,
        _post: string,
        _dto: unknown,
        _progress: unknown,
        checkpoints: { beforeNativeDispatch: (tx: object) => Promise<void> },
      ) => {
        await checkpoints.beforeNativeDispatch(transaction);
        return {};
      },
    );

    await expect(
      service.createAndSchedule(
        'user-1',
        payload,
        jest.fn(),
        new AbortController().signal,
      ),
    ).resolves.toMatchObject({ status: 'SCHEDULED' });
    expect(attach).toHaveBeenNthCalledWith(1, transaction, {
      telegramChannelId: 'channel-1',
      managedPostId: 'post-channel-1',
      postGroupId: 'group-1',
    });
    expect(beforeSchedule).toHaveBeenNthCalledWith(1, transaction, {
      telegramChannelId: 'channel-1',
      managedPostId: 'post-channel-1',
      postGroupId: 'group-1',
    });
    expect(attach.mock.invocationCallOrder[0]).toBeLessThan(
      telegram.scheduleManagedPost.mock.invocationCallOrder[0],
    );
    expect(finish).toHaveBeenCalledWith(null);
    expect(plans.savePlacements).not.toHaveBeenCalled();
  });

  it('rechecks the linked Direct VP post before the resumed send', async () => {
    const { service, plans, telegram, directDrafts } = setup();
    const placement = {
      telegramChannelId: 'channel-1',
      managedPostId: 'saved-post',
    };
    const beforeSchedule = jest
      .fn()
      .mockRejectedValue(new Error('The saved plan changed.'));
    const send = jest.fn();
    plans.resumeSchedulingContext.mockResolvedValue({
      dto: payload,
      placements: [placement],
      pendingPostIds: new Set([placement.managedPostId]),
    });
    directDrafts.forPlan.mockResolvedValue({
      attach: jest.fn(),
      beforeSchedule,
      finish: jest.fn().mockResolvedValue({ id: 'plan-1' }),
    });
    telegram.scheduleManagedPost.mockImplementation(
      async (
        _actor: string,
        _channel: string,
        _post: string,
        _dto: unknown,
        _progress: unknown,
        checkpoints: { beforeNativeDispatch: (tx: object) => Promise<void> },
      ) => {
        await checkpoints.beforeNativeDispatch({});
        send();
        return {};
      },
    );

    await expect(
      service.resume(
        'user-1',
        'plan-1',
        jest.fn(),
        new AbortController().signal,
      ),
    ).rejects.toThrow('The saved plan changed.');
    expect(beforeSchedule).toHaveBeenCalledWith({}, placement);
    expect(telegram.createManagedPost).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(plans.savePlacements).not.toHaveBeenCalled();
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
    );
  });

  it('keeps a resumable plan when Telegram scheduling fails', async () => {
    const { service, plans, telegram, systemPostGroups } = setup();
    telegram.scheduleManagedPost.mockRejectedValueOnce(
      new Error('Telegram rejected scheduling'),
    );

    await expect(
      service.createAndSchedule(
        'user-1',
        payload,
        jest.fn(),
        new AbortController().signal,
      ),
    ).rejects.toThrow('Telegram rejected scheduling');

    expect(plans.create).toHaveBeenCalled();
    expect(telegram.deleteManagedPost).not.toHaveBeenCalled();
    expect(plans.savePlacements).toHaveBeenLastCalledWith(
      'user-1',
      'plan-1',
      expect.objectContaining({
        placements: [expect.objectContaining({ managedPostId: 'post-1' })],
        lastError: 'Telegram rejected scheduling',
      }),
    );
    expect(systemPostGroups.ensureMutualPromotionGroup).toHaveBeenCalledTimes(
      1,
    );
  });

  it('rejects a past replacement before it can remove posts or change the plan status', async () => {
    const { service, plans, telegram } = setup();
    jest.setSystemTime(new Date('2026-09-18T08:00:00.000Z'));

    await expect(
      service.replaceAndSchedule(
        'user-1',
        'plan-1',
        payload,
        jest.fn(),
        new AbortController().signal,
      ),
    ).rejects.toThrow('Every publishing post must be scheduled in the future');

    expect(plans.markRescheduling).not.toHaveBeenCalled();
    expect(telegram.deleteManagedPost).not.toHaveBeenCalled();
  });

  it('uses each publisher placement time when replacing a plan', async () => {
    const { service, plans, telegram } = setup();
    jest.setSystemTime(new Date('2026-09-18T08:00:00.000Z'));
    const editedPayload = {
      ...payload,
      // This is the old default value retained for tracking/display. The
      // actual posts below are explicitly scheduled for a future time.
      scheduledAt: '2026-09-15T08:00:00.000Z',
      publicationPost: {
        ...payload.publicationPost,
        publisherPlacements: payload.publicationPost.publisherPlacements.map(
          (placement, index) => ({
            ...placement,
            scheduledAt: `2026-09-20T0${8 + index}:00:00.000Z`,
          }),
        ),
      },
    };

    await service.replaceAndSchedule(
      'user-1',
      'plan-1',
      editedPayload,
      jest.fn(),
      new AbortController().signal,
    );

    expect(plans.claimRescheduling).toHaveBeenCalledWith('user-1', 'plan-1');
    expect(telegram.scheduleManagedPost).toHaveBeenCalledWith(
      'user-1',
      'channel-1',
      'post-1',
      { scheduledAt: '2026-09-20T08:00:00.000Z' },
    );
  });

  it('creates and persists all five posts when activating a draft with an old anchor', async () => {
    const { service, plans, telegram, systemPostGroups } = setup();
    jest.setSystemTime(new Date('2026-10-27T21:30:00.000Z'));
    plans.placementsForReschedule.mockResolvedValue([]);
    telegram.createManagedPost
      .mockReset()
      .mockImplementation((_userId: string, channelId: string) =>
        Promise.resolve({ id: `post-${channelId}` }),
      );
    systemPostGroups.ensureMutualPromotionGroup
      .mockReset()
      .mockResolvedValue({ id: 'mutual-group' });
    const channelIds = Array.from(
      { length: 5 },
      (_, index) => `channel-${index + 1}`,
    );
    const draft = {
      ...payload,
      publisherChannelIds: channelIds,
      scheduledAt: '2026-10-27T12:13:00.000Z',
      publicationPost: {
        ...payload.publicationPost,
        publisherPlacements: channelIds.map((telegramChannelId) => ({
          telegramChannelId,
          scheduledAt: '2026-10-30T08:10:00.000Z',
        })),
      },
    };

    await service.replaceAndSchedule(
      'user-1',
      'plan-1',
      draft,
      jest.fn(),
      new AbortController().signal,
    );

    expect(telegram.createManagedPost).toHaveBeenCalledTimes(5);
    expect(telegram.scheduleManagedPost).toHaveBeenCalledTimes(5);
    expect(plans.replaceScheduled).toHaveBeenCalledWith(
      'user-1',
      'plan-1',
      draft,
      channelIds.map((telegramChannelId) => ({
        telegramChannelId,
        managedPostId: `post-${telegramChannelId}`,
        postGroupId: 'mutual-group',
      })),
    );
  });

  it('deletes active remote posts and publishes their replacements immediately', async () => {
    const { service, plans, telegram, remoteDeletion } = setup();
    remoteDeletion.deletePublishedManagedPosts.mockResolvedValue({
      failed: false,
      results: [{ success: true }],
    });

    await service.replaceAndPublishNow(
      'user-1',
      'plan-1',
      payload,
      jest.fn(),
      new AbortController().signal,
    );

    expect(remoteDeletion.deletePublishedManagedPosts).not.toHaveBeenCalled();
    expect(telegram.deleteManagedPost).toHaveBeenCalledWith(
      'user-1',
      'old-channel',
      'old-post',
    );
    expect(plans.placementsForReschedule).toHaveBeenCalledWith(
      'user-1',
      'plan-1',
    );
    expect(telegram.publishManagedPostNow).toHaveBeenCalledWith(
      'user-1',
      'channel-1',
      'post-1',
      {},
    );
    expect(plans.replaceScheduled).toHaveBeenCalledWith(
      'user-1',
      'plan-1',
      expect.objectContaining({ scheduledAt: expect.any(String) }),
      expect.any(Array),
      'ACTIVE',
    );
  });

  it('keeps the placement when Telegram cannot confirm exact cancellation', async () => {
    const { service, plans, remoteDeletion } = setup();
    plans.removalContext.mockResolvedValue({
      workspaceId: 'workspace-1',
      remotePostIds: ['post-1'],
    });
    remoteDeletion.deletePublishedManagedPosts.mockResolvedValue({ failed: 1 });

    await expect(service.remove('user-1', 'plan-1')).rejects.toMatchObject({
      status: 409,
    });
    expect(remoteDeletion.deletePublishedManagedPosts).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      managedPostIds: ['post-1'],
      exactNativeSchedules: true,
      beforeRemoteMutation: expect.any(Function),
    });
    expect(plans.remove).not.toHaveBeenCalled();
  });

  it('does not delete a Telegram post twice after remote deletion succeeds', async () => {
    const { service, plans, telegram, remoteDeletion } = setup();
    plans.removalContext.mockResolvedValue({
      workspaceId: 'workspace-1',
      remotePostIds: ['old-post'],
    });
    remoteDeletion.deletePublishedManagedPosts.mockResolvedValue({
      failed: false,
      deleted: 1,
      skipped: 0,
      results: [{ postId: 'old-post', success: true }],
    });
    const progress = jest.fn();

    await service.replaceAndPublishNow(
      'user-1',
      'plan-1',
      payload,
      progress,
      new AbortController().signal,
    );

    expect(remoteDeletion.deletePublishedManagedPosts).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      managedPostIds: ['old-post'],
      exactNativeSchedules: true,
      beforeRemoteMutation: expect.any(Function),
    });
    expect(telegram.deleteManagedPost).not.toHaveBeenCalledWith(
      'user-1',
      'old-channel',
      'old-post',
    );
    expect(telegram.publishManagedPostNow).toHaveBeenCalledTimes(2);
    expect(progress).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: 'DELETING',
        message: 'Deleted 1 of 1 existing posts',
        success: true,
      }),
      2,
      expect.any(Number),
    );
  });

  it('keeps the plan for retry when a progress checkpoint cannot be saved', async () => {
    const { service, plans, telegram } = setup();
    plans.savePlacements.mockRejectedValueOnce(new Error('Persistence failed'));

    await expect(
      service.createAndSchedule(
        'user-1',
        payload,
        jest.fn(),
        new AbortController().signal,
      ),
    ).rejects.toThrow('Persistence failed');

    expect(telegram.deleteManagedPost).not.toHaveBeenCalled();
    expect(plans.remove).not.toHaveBeenCalled();
  });

  it('resumes only channels without a saved managed post', async () => {
    const { service, plans, telegram, systemPostGroups } = setup();
    telegram.createManagedPost.mockReset().mockResolvedValue({ id: 'post-2' });
    systemPostGroups.ensureMutualPromotionGroup
      .mockReset()
      .mockResolvedValue({ id: 'group-2' });

    await service.resume(
      'user-1',
      'plan-1',
      jest.fn(),
      new AbortController().signal,
    );

    expect(telegram.createManagedPost).toHaveBeenCalledTimes(1);
    expect(telegram.createManagedPost).toHaveBeenCalledWith(
      'user-1',
      'channel-2',
      expect.any(Object),
      { groupId: 'group-2' },
    );
    expect(telegram.scheduleManagedPost).toHaveBeenCalledTimes(1);
    expect(plans.savePlacements).toHaveBeenLastCalledWith('user-1', 'plan-1', {
      placements: [
        expect.objectContaining({ telegramChannelId: 'channel-1' }),
        expect.objectContaining({ telegramChannelId: 'channel-2' }),
      ],
      lastError: null,
    });
  });

  it('cancels the old scheduled post and reuses permanent mutual-promotion groups', async () => {
    const { service, plans, telegram } = setup();

    await service.replaceAndSchedule(
      'user-1',
      'plan-1',
      payload,
      jest.fn(),
      new AbortController().signal,
    );

    expect(telegram.deleteManagedPost).toHaveBeenCalledWith(
      'user-1',
      'old-channel',
      'old-post',
    );
    expect(plans.claimRescheduling).toHaveBeenCalledWith('user-1', 'plan-1');
    expect(plans.replaceScheduled).toHaveBeenCalledWith(
      'user-1',
      'plan-1',
      payload,
      [
        {
          telegramChannelId: 'channel-1',
          managedPostId: 'post-1',
          postGroupId: 'group-1',
        },
        {
          telegramChannelId: 'channel-2',
          managedPostId: 'post-2',
          postGroupId: 'group-2',
        },
      ],
    );
  });

  it('keeps a failed edit as a truthful draft without deleting shared system groups', async () => {
    const { service, plans, telegram, systemPostGroups } = setup();
    telegram.scheduleManagedPost.mockRejectedValueOnce(
      new Error('Telegram rejected edited schedule'),
    );

    await expect(
      service.replaceAndSchedule(
        'user-1',
        'plan-1',
        payload,
        jest.fn(),
        new AbortController().signal,
      ),
    ).rejects.toThrow('Telegram rejected edited schedule');

    expect(telegram.deleteManagedPost).toHaveBeenCalledWith(
      'user-1',
      'channel-1',
      'post-1',
    );
    expect(systemPostGroups.ensureMutualPromotionGroup).toHaveBeenCalledTimes(
      1,
    );
    expect(plans.markRescheduling).toHaveBeenLastCalledWith(
      'user-1',
      'plan-1',
      'Telegram rejected edited schedule',
    );
  });
});
