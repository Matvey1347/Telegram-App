import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  publishAdPlacement,
  type AdPublicationPlacement,
} from './telegram-ad-single-placement-publication';

describe('publishAdPlacement', () => {
  it('sends nothing for a cancelled placement', async () => {
    const publish = jest.fn();
    const update = jest.fn();

    await expect(
      publishAdPlacement(
        { telegramAdSalePlacement: { update } } as unknown as PrismaService,
        {
          status: 'CANCELLED',
          managedPostId: 'm1',
        } as AdPublicationPlacement,
        publish,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(publish).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});
