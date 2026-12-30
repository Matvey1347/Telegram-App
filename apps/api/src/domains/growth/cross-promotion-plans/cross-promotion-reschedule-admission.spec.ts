import { BadRequestException, ConflictException } from '@nestjs/common';
import { CrossPromotionScheduleAdmissionService } from './cross-promotion-schedule-admission.service';
import type { CreateCrossPromotionPlanDto } from './dto';

const FUTURE = '2100-01-02T10:00:00.000Z';
const EARLIER = '2100-01-01T08:00:00.000Z';
const PAST = '2000-01-01T08:00:00.000Z';

const dto = (second = EARLIER) =>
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
        { telegramChannelId: 'channel-1', scheduledAt: FUTURE },
        { telegramChannelId: 'channel-2', scheduledAt: second },
      ],
    },
    scheduledAt: FUTURE,
  }) as unknown as CreateCrossPromotionPlanDto;

const DB = { tx: true };

function setup() {
  const admitted = { job: { id: 'job-1' }, replayed: false };
  const jobs = {
    findReplay: jest.fn().mockResolvedValue(null),
    assertSubjectIdle: jest.fn().mockResolvedValue(undefined),
    // Like the job layer: the item's own write runs with the job's client.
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
    markRescheduling: jest.fn().mockResolvedValue(undefined),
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

describe('CrossPromotionScheduleAdmissionService.reschedule', () => {
  it('takes the plan with the new intent and starts the reschedule job', async () => {
    const { service, jobs, plans, admitted } = setup();
    const body = dto();

    await expect(
      service.reschedule('u1', 'plan-1', body, 'key-00000001'),
    ).resolves.toBe(admitted);

    // The plan is taken with the job's client, in the job's transaction.
    expect(plans.claimRescheduling).toHaveBeenCalledWith(
      'u1',
      'plan-1',
      body,
      DB,
      expect.any(String),
    );
    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'w1',
        actorUserId: 'u1',
        kind: 'cross_promotion.reschedule',
        idempotencyKey: 'key-00000001',
        subject: {
          type: 'CROSS_PROMOTION_PLAN',
          id: 'plan-1',
          title: 'Promotion',
        },
        total: 2,
        phase: 'VALIDATING',
        deadlineAt: new Date(EARLIER),
      }),
    );
  });

  it('answers a repeat by key without taking the plan again', async () => {
    const { service, jobs, plans } = setup();
    const replay = { job: { id: 'job-1' }, replayed: true };
    jobs.findReplay.mockResolvedValue(replay);

    await expect(
      service.reschedule('u1', 'plan-1', dto(), 'key-00000001'),
    ).resolves.toBe(replay);

    expect(plans.claimRescheduling).not.toHaveBeenCalled();
    expect(jobs.admit).not.toHaveBeenCalled();
  });

  it('refuses a time in the past before the plan is touched', async () => {
    const { service, plans, jobs } = setup();

    await expect(
      service.reschedule('u1', 'plan-1', dto(PAST), 'key-00000001'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(plans.claimRescheduling).not.toHaveBeenCalled();
    expect(jobs.admit).not.toHaveBeenCalled();
  });

  it('refuses a plan with an unfinished job before taking it', async () => {
    const { service, plans, jobs } = setup();
    jobs.assertSubjectIdle.mockRejectedValue(new ConflictException('busy'));

    await expect(
      service.reschedule('u1', 'plan-1', dto(), 'key-00000001'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(plans.claimRescheduling).not.toHaveBeenCalled();
  });

  it('leaves the plan untouched when the job is refused', async () => {
    const { service, plans, jobs } = setup();
    jobs.admit.mockRejectedValue(new Error('db down'));

    await expect(
      service.reschedule('u1', 'plan-1', dto(), 'key-00000001'),
    ).rejects.toThrow('db down');

    // The claim is a write of the job's transaction: nothing to undo here.
    expect(plans.markRescheduling).not.toHaveBeenCalled();
  });

  it('answers a concurrent copy of the request with the job it started', async () => {
    const { service, plans, jobs } = setup();
    const replay = { job: { id: 'job-1' }, replayed: true };
    jobs.findReplay.mockResolvedValueOnce(null).mockResolvedValueOnce(replay);
    plans.claimRescheduling.mockRejectedValue(
      new BadRequestException('already being changed'),
    );

    await expect(
      service.reschedule('u1', 'plan-1', dto(), 'key-00000001'),
    ).resolves.toBe(replay);
  });

  it('answers a copy that meets the job of its twin at the idle check with that job', async () => {
    const { service, jobs } = setup();
    const replay = { job: { id: 'job-1' }, replayed: true };
    jobs.findReplay.mockResolvedValueOnce(null).mockResolvedValueOnce(replay);
    jobs.assertSubjectIdle.mockRejectedValue(new ConflictException('busy'));

    await expect(
      service.reschedule('u1', 'plan-1', dto(), 'key-00000001'),
    ).resolves.toBe(replay);
  });
});

it('stores the same claim identity in the new job and the plan transaction', async () => {
  const { service, jobs, plans } = setup();
  await service.reschedule('u1', 'plan-1', dto(), 'key-claim-identity');
  const admitted = jobs.admit.mock.calls[0][0] as unknown as {
    payload: { rescheduleClaimToken: string };
  };
  const token = admitted.payload.rescheduleClaimToken;
  expect(token).toEqual(expect.any(String));
  expect(plans.claimRescheduling).toHaveBeenCalledWith(
    'u1',
    'plan-1',
    dto(),
    DB,
    token,
  );
});
