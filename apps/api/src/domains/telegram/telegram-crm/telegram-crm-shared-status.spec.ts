import { retryCrmDeadlock } from './telegram-crm-shared-status';

describe('retryCrmDeadlock', () => {
  it('retries a PostgreSQL deadlock reported by a raw Prisma query', async () => {
    const operation = jest
      .fn()
      .mockRejectedValueOnce({ code: 'P2010', meta: { code: '40P01' } })
      .mockResolvedValue('saved');
    await expect(retryCrmDeadlock(operation)).resolves.toBe('saved');
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it('does not retry unrelated raw query errors', async () => {
    const error = { code: 'P2010', meta: { code: '23505' } };
    const operation = jest.fn().mockRejectedValue(error);
    await expect(retryCrmDeadlock(operation)).rejects.toBe(error);
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('retries a deadlock reported by the PostgreSQL driver adapter', async () => {
    const operation = jest
      .fn()
      .mockRejectedValueOnce({
        code: 'P2010',
        meta: { driverAdapterError: { cause: { originalCode: '40P01' } } },
      })
      .mockResolvedValue('saved');
    await expect(retryCrmDeadlock(operation)).resolves.toBe('saved');
    expect(operation).toHaveBeenCalledTimes(2);
  });
});
