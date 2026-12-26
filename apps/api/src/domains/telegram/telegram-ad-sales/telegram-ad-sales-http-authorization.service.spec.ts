import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';

describe('Telegram Ad Sales HTTP financial authorization', () => {
  function fixture(keys: string[]) {
    const access = { workspaceId: 'workspace', memberId: 'member' };
    const authorization = {
      require: jest.fn((_user: string, permission: string) => {
        if (!keys.includes(permission))
          return Promise.reject(new ForbiddenException(permission));
        return Promise.resolve(access);
      }),
      can: jest.fn((_user: string, permission: string) =>
        Promise.resolve(keys.includes(permission)),
      ),
      scope: jest.fn((_user: string, own: string, any: string) => {
        if (keys.includes(any)) return Promise.resolve({});
        if (keys.includes(own))
          return Promise.resolve({ assignedMemberId: access.memberId });
        return Promise.reject(new ForbiddenException());
      }),
    };
    const findFirst = jest.fn().mockResolvedValue({ id: 'sale' });
    const prisma = { telegramAdSale: { findFirst } };
    return {
      service: new TelegramAdSalesHttpAuthorizationService(
        prisma as never,
        authorization as never,
      ),
      findFirst,
    };
  }

  it('lets a member who edits only their own sales open only a sale assigned to them (#9854)', async () => {
    const { service, findFirst } = fixture([
      'adSales.sales.view',
      'adSales.sales.editOwn',
    ]);
    await expect(service.canView('user', 'sale')).resolves.toBe(true);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'sale',
          workspaceId: 'workspace',
          assignedMemberId: 'member',
        },
      }),
    );
    findFirst.mockResolvedValue(null);
    await expect(service.canView('user', 'sale')).resolves.toBe(false);
    await expect(fixture([]).service.canView('user', 'sale')).resolves.toBe(
      false,
    );
  });

  it('restricts a batch payment to editable sales and requires payment access', async () => {
    const keys = ['adSales.sales.view', 'adSales.sales.editOwn'];
    await expect(fixture(keys).service.paymentScope('user')).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      fixture([...keys, 'adSales.sales.registerPayment']).service.paymentScope(
        'user',
      ),
    ).resolves.toEqual({ assignedMemberId: 'member' });
  });

  it('requires registerPayment in addition to edit permission', async () => {
    const { service, findFirst } = fixture([
      'adSales.sales.view',
      'adSales.sales.editAny',
    ]);
    await expect(
      service.requireSale('user', 'sale', 'edit', true),
    ).rejects.toThrow(ForbiddenException);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('scopes a payment edit to the workspace and assigned member', async () => {
    const { service, findFirst } = fixture([
      'adSales.sales.view',
      'adSales.sales.editOwn',
      'adSales.sales.registerPayment',
    ]);
    await service.requireSale('user', 'sale', 'edit', true);
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        id: 'sale',
        workspaceId: 'workspace',
        assignedMemberId: 'member',
      },
      select: { id: true },
    });
    findFirst.mockResolvedValueOnce(null);
    await expect(
      service.requireSale('user', 'other-sale', 'edit', true),
    ).rejects.toThrow(NotFoundException);
  });

  it('does not let create-only access register checkout cash', async () => {
    const { service } = fixture(['adSales.sales.create']);
    await expect(service.requireCreate('user')).resolves.toBe('workspace');
    await expect(service.requireCreate('user', true)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('resolves the workspace only after authorizing sale visibility', async () => {
    const { service, findFirst } = fixture([
      'adSales.sales.view',
      'adSales.sales.editOwn',
    ]);
    await expect(service.requireSale('user', 'sale', 'view')).resolves.toBe(
      'workspace',
    );
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        id: 'sale',
        workspaceId: 'workspace',
        assignedMemberId: 'member',
      },
      select: { id: true },
    });
  });
});
