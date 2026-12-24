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

describe('cross-promotion partner channels removal', () => {
  it('accepts a payload without partner channels', async () => {
    await expect(pipe.transform(payload, meta)).resolves.toBeDefined();
  });

  it('rejects the removed partnerChannelIds field', async () => {
    await expect(
      pipe.transform({ ...payload, partnerChannelIds: ['legacy'] }, meta),
    ).rejects.toBeDefined();
  });
});
