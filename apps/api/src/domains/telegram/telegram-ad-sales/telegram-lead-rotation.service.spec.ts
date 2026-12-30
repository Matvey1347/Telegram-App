import { TelegramLeadRotationService } from './telegram-lead-rotation.service';

describe('lead rotation read', () => {
  it('uses the CRM ownership scope in a single batch and searches all statuses', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const readScope = jest.fn().mockResolvedValue({ workspaceId: 'ws', ownerMemberId: 'member' });
    const service = new TelegramLeadRotationService({ telegramAdvertiser: { findMany } } as never, { readScope } as never);
    await service.list('user');
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({ workspaceId: 'ws', ownerMemberId: 'member', manualSalesStatus: 'LEADS', archivedAt: null }) }));
    expect(findMany.mock.calls[0][0].select.channels.where).toMatchObject({ workspaceId: 'ws' });
    expect(findMany.mock.calls[0][0].select.channels.select.links.where).toMatchObject({ workspaceId: 'ws' });
    await service.list('user', 'alice');
    const where = findMany.mock.calls[1][0].where;
    expect(where).toMatchObject({ workspaceId: 'ws', ownerMemberId: 'member', archivedAt: null });
    expect(where.manualSalesStatus).toBeUndefined();
    expect(where.OR).toEqual(expect.arrayContaining([expect.objectContaining({ displayName: expect.objectContaining({ contains: 'alice' }) })]));
    expect(where.OR).toEqual(expect.arrayContaining([expect.objectContaining({ contacts: expect.any(Object) })]));
    expect(findMany).toHaveBeenCalledTimes(2);
  });
});
