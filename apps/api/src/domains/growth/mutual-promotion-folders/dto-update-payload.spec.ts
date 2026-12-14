import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { UpdateMutualPromotionFolderDto } from './dto';

const pipe = new ValidationPipe({
  whitelist: true,
  transform: true,
  forbidNonWhitelisted: true,
});
const meta = {
  type: 'body' as const,
  metatype: UpdateMutualPromotionFolderDto,
};

describe('UpdateMutualPromotionFolderDto runtime validation', () => {
  const base = {
    title: 'VP draft',
    titleTemplate: 'VP draft',
    startsAt: '2030-01-01T10:00:00.000Z',
    endsAt: '2030-01-02T10:00:00.000Z',
    notes: null,
    expenseAllocation: null,
    participants: [
      {
        telegramChannelId: 'c1',
        role: 'PUBLISHER',
        inviteLinkId: 'l1',
        expense: null,
      },
      {
        telegramChannelId: 'c2',
        role: 'PAID',
        inviteLinkId: 'l2',
        expense: { accountId: 'a1', amount: 5 },
      },
    ],
  };
  it('accepts the payload the web form sends when editing a draft', async () => {
    await expect(pipe.transform(base, meta)).resolves.toBeDefined();
  });
  it('accepts an equal expense allocation over paid participants', async () => {
    await expect(
      pipe.transform(
        {
          ...base,
          assignedMemberId: null,
          participants: base.participants.map((row) => ({
            ...row,
            role: 'PAID',
            expense: null,
          })),
          expenseAllocation: {
            mode: 'EQUAL',
            accountId: 'a1',
            totalAmount: 10.5,
          },
        },
        meta,
      ),
    ).resolves.toBeDefined();
  });
});
