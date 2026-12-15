import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { CreateCrossPromotionPlanDto } from './dto';

const pipe = new ValidationPipe({
  whitelist: true,
  transform: true,
  forbidNonWhitelisted: true,
});
const meta = { type: 'body' as const, metatype: CreateCrossPromotionPlanDto };
const payload = {
  kind: 'DIRECT_MUTUAL',
  title: 'Promotion',
  publisherChannelIds: ['publisher'],
  targets: [],
  publicationPost: {},
  scheduledAt: '2030-01-01T10:00:00.000Z',
};

describe('cross-promotion rollout compatibility', () => {
  it.each([undefined, [], ['legacy-partner']])(
    'accepts partner channels %s',
    async (ids) => {
      const body =
        ids === undefined ? payload : { ...payload, partnerChannelIds: ids };
      await expect(pipe.transform(body, meta)).resolves.toBeDefined();
    },
  );
});
