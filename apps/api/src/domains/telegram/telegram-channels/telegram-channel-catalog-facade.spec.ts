import { TelegramChannelCatalogService } from './telegram-channel-catalog.service';

describe('TelegramChannelCatalogService list facade', () => {
  it('delegates findAll and selectOptions to the list service unchanged', async () => {
    const listService = {
      findAll: jest.fn().mockResolvedValue({ items: [] }),
      selectOptions: jest.fn().mockResolvedValue([{ id: 'c1' }]),
    };
    const facade = new TelegramChannelCatalogService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      listService as never,
    );
    const listQuery = { page: 2 } as never;
    const selectQuery = { owned: true } as never;

    await expect(facade.findAll('u1', listQuery)).resolves.toEqual({
      items: [],
    });
    await expect(facade.selectOptions('u1', selectQuery)).resolves.toEqual([
      { id: 'c1' },
    ]);
    expect(listService.findAll).toHaveBeenCalledWith('u1', listQuery);
    expect(listService.selectOptions).toHaveBeenCalledWith('u1', selectQuery);
  });
});
