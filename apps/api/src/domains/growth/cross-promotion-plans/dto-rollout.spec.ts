import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { CreateCrossPromotionPlanDto, UpdateCrossPromotionPlanDetailsDto } from './dto';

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

  it('accepts independent promos of one channel and keeps their identities', async () => {
    const targets = [
      {
        clientId: 'one',
        telegramChannelId: 'channel',
        promoId: 'p1',
        inviteLinkId: 'link1',
      },
      {
        clientId: 'two',
        telegramChannelId: 'channel',
        inviteLinkId: 'link2',
        customPost: {
          text: 'Second post',
          title: '',
          imageUrls: [],
          buttonRows: [],
        },
      },
    ];
    await expect(
      pipe.transform({ ...payload, targets }, meta),
    ).resolves.toMatchObject({ targets });
  });

  it('accepts the individual-post mode when saving edited targets', async () => {
    await expect(
      pipe.transform(
        { title: 'Promotion', targets: [], partnerPostSource: 'PROMO' },
        {
          type: 'body',
          metatype: UpdateCrossPromotionPlanDetailsDto,
        },
      ),
    ).resolves.toMatchObject({ partnerPostSource: 'PROMO' });
  });

  it('accepts an edited custom partner post', async () => {
    const partnerPublicationPost = { title: '', text: 'Updated', imageUrls: [], buttonRows: [] };
    await expect(pipe.transform({ title: 'Promotion', partnerPublicationPost }, {
      type: 'body', metatype: UpdateCrossPromotionPlanDetailsDto,
    })).resolves.toMatchObject({ partnerPublicationPost });
  });
});
