import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { TelegramAdSalesCheckoutService } from './telegram-ad-sales-checkout.service';
import { TelegramAdSalesController } from './telegram-ad-sales.controller';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';

type Where = {
  where: { workspaceId: string; idempotencyKey?: string; id?: string };
};
const at = new Date('2026-06-15T14:00:00.000Z');
const row = {
  id: 'sale-1',
  createdByUserId: 'author',
  placements: [
    ['with-post', 'post-1', 'SCHEDULED'],
    ['not-scheduled', 'post-2', 'RESERVED'],
    ['no-post', null, 'RESERVED'],
    ['cancelled', 'post-3', 'CANCELLED'],
  ].map(([telegramChannelId, managedPostId, status]) => ({
    telegramChannelId,
    managedPostId,
    status,
    scheduledAt: at,
  })),
};

/** One deal of the first workspace, seen by those who may view it. */
function controller({
  workspaceId = 'workspace-1',
  create = true,
  view = () => Promise.resolve(),
  jobs = [],
}: {
  workspaceId?: string;
  create?: boolean;
  view?: () => Promise<void>;
  jobs?: object[];
} = {}) {
  const findFirst = jest.fn(({ where }: Where) =>
    Promise.resolve(
      where.workspaceId === 'workspace-1' &&
        where.idempotencyKey === 'checkout-1'
        ? row
        : null,
    ),
  );
  // A later payment has a key of its own, which is not a checkout key.
  const findPayment = jest.fn(() =>
    Promise.resolve({ telegramAdSaleId: 'sale-1' }),
  );
  const none = {} as never;
  const checkout = new TelegramAdSalesCheckoutService(
    {
      telegramAdSale: { findFirst },
      telegramAdSalePayment: { findFirst: findPayment },
      workspaceJob: { findMany: () => Promise.resolve(jobs) },
    } as never,
    none,
    none,
    none,
    none,
    none,
    none,
  );
  const access = new TelegramAdSalesHttpAuthorizationService(none, none);
  jest
    .spyOn(access, 'requireCreate')
    .mockImplementation(() =>
      create
        ? Promise.resolve(workspaceId)
        : Promise.reject(new ForbiddenException()),
    );
  const requireSale = jest
    .spyOn(access, 'requireSale')
    .mockImplementation(view as never);
  return {
    findFirst,
    requireSale,
    find: (key = 'checkout-1', userId = 'user-1') =>
      new TelegramAdSalesController(
        none,
        none,
        checkout,
        none,
        none,
        none,
        access,
        none,
        none,
      ).checkoutAttempt({ sub: userId } as never, key),
  };
}
const nothing = { recorded: false, saleId: null };

describe('checkout attempt lookup (#9854)', () => {
  it('finds the deal by its key and says which placements have a post that will go out', async () => {
    const { find, requireSale } = controller();
    const scheduledAt = at.toISOString();
    await expect(find('checkout-1', 'author')).resolves.toEqual({
      recorded: true,
      saleId: 'sale-1',
      placements: [
        { channelId: 'with-post', scheduledAt, postReady: true },
        { channelId: 'not-scheduled', scheduledAt, postReady: false },
        { channelId: 'no-post', scheduledAt, postReady: false },
        { channelId: 'cancelled', scheduledAt, postReady: false },
      ],
    });
    expect(requireSale).toHaveBeenCalledWith('author', 'sale-1', 'view');
  });

  it('misses no post while the job of the deal is still making them', async () => {
    const { find } = controller({ jobs: [{ subjectId: 'sale-1' }] });
    const { placements } = await find('checkout-1', 'author');
    expect(placements?.map((item) => [item.channelId, item.postReady])).toEqual(
      [
        ['with-post', true],
        ['not-scheduled', true],
        ['no-post', true],
        ['cancelled', false],
      ],
    );
  });

  it('gives a member who may open somebody else’s deal the link, not the state of its posts', async () => {
    await expect(controller().find('checkout-1', 'user-1')).resolves.toEqual({
      recorded: true,
      saleId: 'sale-1',
    });
  });

  it('says that nothing was recorded for an unknown key or a key of a payment', async () => {
    await expect(controller().find('payment-key-1')).resolves.toEqual(nothing);
  });

  it.each([
    '',
    ' ',
    'short',
    'key with spaces',
    `${'k'.repeat(129)}`,
    '%00%00%00%00',
  ])(
    'refuses the malformed key %j before it reaches the database',
    async (key) => {
      const { find, findFirst } = controller();
      await expect(find(key)).rejects.toThrow(BadRequestException);
      expect(findFirst).not.toHaveBeenCalled();
    },
  );

  it('never shows a deal of another workspace or to a member who may not sell', async () => {
    await expect(
      controller({ workspaceId: 'workspace-2' }).find(),
    ).resolves.toEqual(nothing);
    const { find, findFirst } = controller({ create: false });
    await expect(find()).rejects.toThrow(ForbiddenException);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it.each([new NotFoundException(), new ForbiddenException()])(
    'hides a deal the member may not open: %s',
    async (refusal) => {
      const { find } = controller({ view: () => Promise.reject(refusal) });
      // Somebody else's deal: only that the key is used.
      await expect(find()).resolves.toEqual({ recorded: true, saleId: null });
      // Also for the member who made it: without the right to view there is nothing but the used key.
      await expect(find('checkout-1', 'author')).resolves.toEqual({
        recorded: true,
        saleId: null,
      });
    },
  );

  it('does not take a failure of the check for a refusal', async () => {
    const { find } = controller({
      view: () => Promise.reject(new Error('database is down')),
    });
    await expect(find()).rejects.toThrow('database is down');
  });
});
