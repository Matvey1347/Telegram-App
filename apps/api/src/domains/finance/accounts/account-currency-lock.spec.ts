import { ConflictException } from '@nestjs/common';
import { lockAccountCurrency } from './account-currency-lock';

describe('lockAccountCurrency', () => {
  const tx = (rows: Record<string, string>) => ({
    $queryRaw: jest.fn(async (_: unknown, id: string) => [
      { currency: rows[id] },
    ]),
  });

  it('passes when every account keeps the currency that was read', async () => {
    const client = tx({ a: 'EUR', b: 'USD' });
    await expect(
      lockAccountCurrency(client as never, [
        { id: 'b', currency: 'USD' },
        { id: 'a', currency: 'EUR' },
        { id: 'a', currency: 'EUR' },
      ]),
    ).resolves.toBeUndefined();
    expect(client.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('rejects when the currency changed after it was read', async () => {
    await expect(
      lockAccountCurrency(tx({ a: 'USD' }) as never, [
        { id: 'a', currency: 'EUR' },
      ]),
    ).rejects.toThrow(ConflictException);
  });
});
