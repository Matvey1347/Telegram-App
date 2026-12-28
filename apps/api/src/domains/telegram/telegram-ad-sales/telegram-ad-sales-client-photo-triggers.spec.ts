import { TelegramAdSalesReadController } from './telegram-ad-sales-read.controller';
import { TelegramCrmController } from '../telegram-crm/telegram-crm.controller';

describe('lists hand shown clients to the photo top-up (task 9889)', () => {
  const user = { sub: 'user-1' } as never;

  it('passes the clients of the sale list', async () => {
    const items = [
      {
        workspaceId: 'workspace-1',
        advertiserId: 'client-1',
        advertiserSummary: { telegramUsername: 'dima', photoUrl: null },
      },
    ];
    const request = jest.fn();
    const controller = new TelegramAdSalesReadController(
      {} as never,
      {} as never,
      { listSales: jest.fn().mockResolvedValue({ items }) } as never,
      {} as never,
      { request } as never,
    );
    await controller.listSales(user, {});
    expect(request).toHaveBeenCalledWith('workspace-1', [
      { id: 'client-1', telegramUsername: 'dima', photoUrl: null },
    ]);
  });

  it('passes the contacts of the CRM list', async () => {
    const items = [{ id: 'client-1', workspaceId: 'workspace-1' }];
    const request = jest.fn();
    const unused = {} as never;
    const controller = new TelegramCrmController(
      { list: jest.fn().mockResolvedValue({ items }) } as never,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      { request } as never,
    );
    await controller.listContacts(user, {});
    expect(request).toHaveBeenCalledWith('workspace-1', items);
  });
});
