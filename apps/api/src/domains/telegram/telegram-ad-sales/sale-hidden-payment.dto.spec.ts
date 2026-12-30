import { ValidationPipe } from '@nestjs/common';
import { TelegramAdSaleEditJobDto } from './telegram-ad-sales-transaction.dto';

it('accepts editing a payment whose account is hidden', async () => {
  const body = {
    placements: [],
    payments: [
      {
        id: 'p',
        amount: 9,
        currency: 'USD',
        paidAt: '2026-12-29T10:00:00.000Z',
        allocations: [],
      },
    ],
  };
  const pipe = new ValidationPipe({ transform: true, whitelist: true });
  const result = await pipe.transform(body, {
    type: 'body',
    metatype: TelegramAdSaleEditJobDto,
  });
  expect(result.payments[0].accountId).toBeUndefined();
});
