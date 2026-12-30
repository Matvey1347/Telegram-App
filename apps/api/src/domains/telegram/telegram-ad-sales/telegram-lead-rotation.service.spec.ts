import { TelegramLeadRotationService } from './telegram-lead-rotation.service';

describe('lead rotation read', () => {
  it('uses the CRM ownership scope in a single batch and searches all statuses', async () => {
    type Query = {
      where: { manualSalesStatus?: string; OR?: unknown };
      select: {
        channels: { where: unknown; select: { links: { where: unknown } } };
      };
    };
    const findMany = jest.fn<Promise<never[]>, [Query]>().mockResolvedValue([]);
    const readScope = jest
      .fn()
      .mockResolvedValue({ workspaceId: 'ws', ownerMemberId: 'member' });
    const service = new TelegramLeadRotationService(
      { telegramAdvertiser: { findMany } } as never,
      { readScope } as never,
    );
    await service.list('user');
    expect(findMany.mock.calls[0][0].where).toMatchObject({
      workspaceId: 'ws',
      ownerMemberId: 'member',
      manualSalesStatus: 'LEADS',
      archivedAt: null,
    });
    expect(findMany.mock.calls[0][0].select.channels.where).toMatchObject({
      workspaceId: 'ws',
    });
    expect(
      findMany.mock.calls[0][0].select.channels.select.links.where,
    ).toMatchObject({ workspaceId: 'ws' });
    await service.list('user', 'alice');
    const where = findMany.mock.calls[1][0].where;
    expect(where).toMatchObject({
      workspaceId: 'ws',
      ownerMemberId: 'member',
      archivedAt: null,
    });
    expect(where.manualSalesStatus).toBeUndefined();
    const alternatives = where.OR as {
      displayName?: { contains?: string };
      contacts?: unknown;
    }[];
    expect(
      alternatives.some((item) => item.displayName?.contains === 'alice'),
    ).toBe(true);
    expect(alternatives.some((item) => item.contacts !== undefined)).toBe(true);
    expect(findMany).toHaveBeenCalledTimes(2);
  });
});

it('does not interpret digits in a username as a phone number', async () => {
  type Query = { where: { OR?: unknown } };
  const findMany = jest.fn<Promise<never[]>, [Query]>().mockResolvedValue([]);
  const service = new TelegramLeadRotationService(
    { telegramAdvertiser: { findMany } } as never,
    { readScope: () => Promise.resolve({ workspaceId: 'ws' }) } as never,
  );
  await service.list('user', '@shop24');
  const terms = findMany.mock.calls[0][0].where.OR as {
    phone?: { contains?: string };
    contacts?: { some: { normalizedValue: { contains: string } } };
  }[];
  expect(
    terms.some(
      (term) =>
        term.phone?.contains === '24' ||
        term.contacts?.some.normalizedValue.contains === '24',
    ),
  ).toBe(false);
});

it('includes an already selected client outside the leads status', async () => {
  type Query = { where: { OR?: unknown } };
  const findMany = jest.fn<Promise<never[]>, [Query]>().mockResolvedValue([]);
  const service = new TelegramLeadRotationService(
    { telegramAdvertiser: { findMany } } as never,
    { readScope: () => Promise.resolve({ workspaceId: 'ws' }) } as never,
  );
  await service.list('user', undefined, 'selected');
  expect(findMany.mock.calls[0][0].where.OR).toEqual([
    { manualSalesStatus: 'LEADS' },
    { id: 'selected' },
  ]);
});
