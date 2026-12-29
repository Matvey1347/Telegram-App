import { CrossPromotionScheduleAdmissionService } from './cross-promotion-schedule-admission.service';
import type { PublicationNowPayload } from './cross-promotion-publication-now-job';
import type { CreateCrossPromotionPlanDto } from './dto';

const AT = '2100-01-02T10:00:00.000Z';

const dto = (at = AT) =>
  ({
    kind: 'DIRECT_MUTUAL',
    title: 'Promotion',
    publisherChannelIds: ['channel-1'],
    partnerChannelIds: [],
    targets: [],
    publicationPost: {
      title: 'Post',
      text: 'Text',
      publisherPublications: [
        {
          id: 'publication-1',
          post: { title: 'Partner', text: 'New copy' },
          placements: [{ telegramChannelId: 'channel-1', scheduledAt: at }],
        },
      ],
    },
    scheduledAt: at,
  }) as unknown as CreateCrossPromotionPlanDto;

function setup() {
  const admitted = { job: { id: 'job-1' }, replayed: false };
  const jobs = {
    findReplay: jest.fn().mockResolvedValue(null),
    admit: jest.fn().mockResolvedValue(admitted),
  };
  const plans = {
    placementsForReschedule: jest.fn().mockResolvedValue([
      {
        telegramChannelId: 'channel-1',
        managedPostId: 'post-1',
        publicationId: 'publication-1',
      },
    ]),
    publicationScheduleForUpdate: jest
      .fn()
      .mockResolvedValue([{ telegramChannelId: 'channel-1', scheduledAt: AT }]),
    managedPostsForPublicationUpdate: jest
      .fn()
      .mockResolvedValue([{ id: 'post-1', telegramChannelId: 'channel-1' }]),
    assertReplaceable: jest.fn().mockResolvedValue(undefined),
  };
  const workspace = {
    resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('w1'),
  };
  const prisma = {
    crossPromotionPlan: {
      findFirst: jest.fn().mockResolvedValue({
        publicationPost: {
          publisherPublications: [{ id: 'publication-1', post: 'old' }],
        },
      }),
    },
  };
  const service = new CrossPromotionScheduleAdmissionService(
    prisma as never,
    workspace as never,
    plans as never,
    jobs as never,
  );
  return { service, jobs, plans, admitted };
}

describe('CrossPromotionScheduleAdmissionService.updatePublication', () => {
  it('starts an update job that carries the new content', async () => {
    const { service, jobs, admitted } = setup();

    await expect(
      service.updatePublication(
        'u1',
        'plan-1',
        ['publication-1'],
        dto(),
        'key-00000001',
      ),
    ).resolves.toBe(admitted);

    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'cross_promotion.update_publication',
        subject: {
          type: 'CROSS_PROMOTION_PLAN',
          id: 'plan-1',
          title: 'Promotion',
        },
        // What is stored now: a later change makes the job stale.
        payload: {
          publicationIds: ['publication-1'],
          dto: dto(),
          base: { 'publication-1': '{"id":"publication-1","post":"old"}' },
        },
        total: 1,
        deadlineAt: new Date(AT),
      }),
    );
  });

  it('refuses a request that names no partner post', async () => {
    const { service, jobs } = setup();

    await expect(
      service.updatePublication('u1', 'plan-1', [], dto(), 'key-00000001'),
    ).rejects.toThrow('Partner post not found');

    expect(jobs.admit).not.toHaveBeenCalled();
  });

  it('refuses a changed time before any job exists', async () => {
    const { service, jobs } = setup();

    await expect(
      service.updatePublication(
        'u1',
        'plan-1',
        ['publication-1'],
        dto('2100-01-03T10:00:00.000Z'),
        'key-00000001',
      ),
    ).rejects.toThrow('cannot be changed in place');

    expect(jobs.admit).not.toHaveBeenCalled();
  });
});

describe('CrossPromotionScheduleAdmissionService.publishPublicationNow', () => {
  it('starts a job that knows the posts to remove and publishes at once', async () => {
    const { service, jobs, plans, admitted } = setup();
    const before = Date.now();

    await expect(
      service.publishPublicationNow(
        'u1',
        'plan-1',
        'publication-1',
        dto(),
        'key-00000001',
      ),
    ).resolves.toBe(admitted);

    const [[request]] = jobs.admit.mock.calls as [
      [{ kind: string; total: number; payload: PublicationNowPayload }],
    ];
    expect(request).toMatchObject({
      kind: 'cross_promotion.publish_publication_now',
      total: 1,
      payload: {
        publicationId: 'publication-1',
        base: { 'publication-1': '{"id":"publication-1","post":"old"}' },
        previousPostIds: ['post-1'],
      },
    });
    const [sent] =
      request.payload.dto.publicationPost.publisherPublications ?? [];
    const at = Date.parse(sent.placements[0].scheduledAt);
    expect(at).toBeGreaterThanOrEqual(before);
    expect(at).toBeLessThanOrEqual(Date.now());
    expect(plans.assertReplaceable).toHaveBeenCalledWith(
      'u1',
      ['post-1'],
      [expect.objectContaining({ telegramChannelId: 'channel-1' })],
    );
  });

  it.each([
    ['is not in the form', 'publication-2', undefined],
    ['has no Telegram posts', 'publication-1', []],
  ])('refuses a partner post that %s', async (_name, id, placements) => {
    const { service, jobs, plans } = setup();
    if (placements) plans.placementsForReschedule.mockResolvedValue(placements);

    await expect(
      service.publishPublicationNow('u1', 'plan-1', id, dto(), 'key-00000001'),
    ).rejects.toThrow('Partner post not found');
    expect(jobs.admit).not.toHaveBeenCalled();
  });

  it('starts nothing when the new post cannot replace the old one', async () => {
    const { service, jobs, plans } = setup();
    plans.assertReplaceable.mockRejectedValue(new Error('too long'));

    await expect(
      service.publishPublicationNow(
        'u1',
        'plan-1',
        'publication-1',
        dto(),
        'key-00000001',
      ),
    ).rejects.toThrow('too long');
    expect(jobs.admit).not.toHaveBeenCalled();
  });
});
