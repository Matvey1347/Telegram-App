import { CrossPromotionScheduleAdmissionService } from './cross-promotion-schedule-admission.service';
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
