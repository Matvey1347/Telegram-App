import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  AddCrossPromotionPendingPublicationDto,
  CreateCrossPromotionPlanDto,
  ScheduleCrossPromotionPlanDto,
} from './dto';

/** As the global pipe checks a body. */
const errors = async (type: new () => object, body: object) =>
  (
    await validate(plainToInstance(type, body), {
      whitelist: true,
      forbidNonWhitelisted: true,
    })
  ).map(({ property }) => property);

const slot = {
  telegramChannelId: 'a',
  scheduledAt: '2030-01-01T10:00:00.000Z',
};
const plan = {
  kind: 'DIRECT_MUTUAL',
  title: 'VP',
  publisherChannelIds: ['a'],
  targets: [],
  publicationPost: {},
  scheduledAt: slot.scheduledAt,
};
const pending = { clientId: 'x', side: 'MINE', placements: [slot] };

describe('bodies with publications whose post is added later', () => {
  it('takes them only where the plan is scheduled by a job', async () => {
    const body = { ...plan, pendingPlacements: [pending] };
    expect(await errors(ScheduleCrossPromotionPlanDto, body)).toEqual([]);
    // Elsewhere they would be dropped silently: the request is refused.
    expect(await errors(CreateCrossPromotionPlanDto, body)).toEqual([
      'pendingPlacements',
    ]);
    expect(await errors(ScheduleCrossPromotionPlanDto, plan)).toEqual([]);
  });

  it.each([
    { ...pending, side: 'OTHER' },
    { ...pending, clientId: ' ' },
    { ...pending, placements: [{ ...slot, scheduledAt: 'soon' }] },
  ])('refuses a wrong one: %j', async (item) => {
    expect(
      await errors(ScheduleCrossPromotionPlanDto, {
        ...plan,
        pendingPlacements: [item],
      }),
    ).toEqual(['pendingPlacements']);
  });

  it('needs a post and slots to add the publication', async () => {
    expect(
      await errors(AddCrossPromotionPendingPublicationDto, {
        post: { text: 'x' },
        placements: [slot],
      }),
    ).toEqual([]);
    expect(await errors(AddCrossPromotionPendingPublicationDto, {})).toEqual([
      'post',
      'placements',
    ]);
  });
});
