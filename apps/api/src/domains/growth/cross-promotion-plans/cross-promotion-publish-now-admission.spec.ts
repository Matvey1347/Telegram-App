import { ConflictException } from '@nestjs/common';
import { CrossPromotionScheduleAdmissionService } from './cross-promotion-schedule-admission.service';
import type { CreateCrossPromotionPlanDto } from './dto';

const PAST = '2000-01-01T08:00:00.000Z';
const FUTURE = '2100-01-02T10:00:00.000Z';

const dto = (at = FUTURE) =>
  ({
    kind: 'OWN_CHANNELS',
    title: 'Promotion',
    publisherChannelIds: ['channel-1', 'channel-2'],
    partnerChannelIds: [],
    targets: [],
    publicationPost: {
      title: 'Post',
      text: 'Text',
      publisherPlacements: [
        { telegramChannelId: 'channel-1', scheduledAt: at },
        { telegramChannelId: 'channel-2', scheduledAt: at },
      ],
    },
    scheduledAt: at,
  }) as unknown as CreateCrossPromotionPlanDto;

const DB = { tx: true };

function setup() {
  const admitted = { job: { id: 'job-1' }, replayed: false };
  const jobs = {
    findReplay: jest.fn().mockResolvedValue(null),
    assertSubjectIdle: jest.fn().mockResolvedValue(undefined),
    admit: jest.fn(
      async (input: { prepare?: (db: unknown) => Promise<void> }) => {
        await input.prepare?.(DB);
        return admitted;
      },
    ),
  };
  const plans = {
    validateForScheduling: jest.fn().mockResolvedValue(undefined),
    claimRescheduling: jest.fn().mockResolvedValue(7),
  };
  const workspace = {
    resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('w1'),
  };
  const service = new CrossPromotionScheduleAdmissionService(
    {} as never,
    workspace as never,
    plans as never,
    jobs as never,
  );
  return { service, jobs, plans, admitted };
}

describe('CrossPromotionScheduleAdmissionService.publishNow', () => {
  it('takes the plan with every post due now and starts the publish-now job', async () => {
    const { service, jobs, plans, admitted } = setup();
    const before = Date.now();

    await expect(
      service.publishNow('u1', 'plan-1', dto(), 'key-00000001'),
    ).resolves.toBe(admitted);

    const claimed = plans.claimRescheduling.mock.calls[0][2] as {
      publicationPost: {
        publisherPlacements: { scheduledAt: string }[];
      };
    };
    for (const placement of claimed.publicationPost.publisherPlacements) {
      expect(Date.parse(placement.scheduledAt)).toBeGreaterThanOrEqual(before);
      expect(Date.parse(placement.scheduledAt)).toBeLessThanOrEqual(
        Date.now(),
      );
    }
    expect(plans.claimRescheduling.mock.calls[0][3]).toBe(DB);
    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'cross_promotion.reschedule_publish_now',
        idempotencyKey: 'key-00000001',
        subject: {
          type: 'CROSS_PROMOTION_PLAN',
          id: 'plan-1',
          title: 'Promotion',
        },
        total: 2,
        // Nothing is due ahead: no deadline to put the job before others.
        deadlineAt: null,
      }),
    );
  });

  it('accepts times in the past: publishing now replaces them', async () => {
    const { service, jobs } = setup();

    await service.publishNow('u1', 'plan-1', dto(PAST), 'key-00000001');

    expect(jobs.admit).toHaveBeenCalled();
  });

  it('answers a repeat by key without taking the plan again', async () => {
    const { service, plans, jobs } = setup();
    const replay = { job: { id: 'job-1' }, replayed: true };
    jobs.findReplay.mockResolvedValue(replay);

    await expect(
      service.publishNow('u1', 'plan-1', dto(), 'key-00000001'),
    ).resolves.toBe(replay);

    expect(plans.claimRescheduling).not.toHaveBeenCalled();
    expect(jobs.admit).not.toHaveBeenCalled();
  });

  it('refuses a plan with an unfinished job before taking it', async () => {
    const { service, plans, jobs } = setup();
    jobs.assertSubjectIdle.mockRejectedValue(new ConflictException('busy'));

    await expect(
      service.publishNow('u1', 'plan-1', dto(), 'key-00000001'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(plans.claimRescheduling).not.toHaveBeenCalled();
  });
});
