import { HistoricalExchangeRateService } from './historical-exchange-rate.service';

describe('HistoricalExchangeRateService', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('stores fresh same-day rates for current reads after an import', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-14T08:00:00.000Z'));
    const createMany = jest.fn().mockResolvedValue({ count: 3 });
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        result: 'success',
        rates: { PLN: 4.21, UAH: 48.5, USD: 1.17 },
      }),
    } as never);
    const service = new HistoricalExchangeRateService({
      exchangeRate: { createMany },
    } as never);

    await expect(
      service.ensureCurrentRates({
        currencies: ['PLN', 'UAH', 'USD'],
        signal: new AbortController().signal,
      }),
    ).resolves.toBe(3);
    const calls = createMany.mock.calls as unknown as Array<
      [{ data: Array<Record<string, unknown>>; skipDuplicates: boolean }]
    >;
    expect(calls[0][0].skipDuplicates).toBe(true);
    expect(
      calls[0][0].data.find((row) => row.targetCurrency === 'UAH'),
    ).toEqual({
      baseCurrency: 'EUR',
      targetCurrency: 'UAH',
      rate: 48.5,
      date: new Date('2026-09-14T00:00:00.000Z'),
      source: 'open.er-api.com',
    });
  });

  it('shares the EUR table across overlapping account reads and cools down absent quotes', async () => {
    const fetchRates = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true, json: async () => ({ result: 'success', rates: { PLN: 4, UAH: 48 } }),
    } as Response);
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const service = new HistoricalExchangeRateService({ exchangeRate: { createMany } } as never);
    const load = (currencies: string[]) => service.ensureCurrentRates({
      currencies, signal: new AbortController().signal, shareTable: true,
    });
    await Promise.all([load(['PLN', 'UAH']), load(['USD', 'UAH'])]);
    expect(fetchRates).toHaveBeenCalledTimes(1);
    expect(await load(['USD'])).toBe(0);
    expect(fetchRates).toHaveBeenCalledTimes(1);
    expect(createMany.mock.calls.flatMap(([input]) => input.data.map((row: { targetCurrency: string }) => row.targetCurrency)).sort())
      .toEqual(['PLN', 'UAH']);
  });

  it('starts a new account table at UTC midnight and dates quotes by request time', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-14T23:59:00Z'));
    const fetchRates = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true, json: async () => ({ result: 'success', rates: { PLN: 4, UAH: 48 } }),
    } as Response);
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const service = new HistoricalExchangeRateService({ exchangeRate: { createMany } } as never);
    const load = (currency: string) => service.ensureCurrentRates({
      currencies: [currency], signal: new AbortController().signal, shareTable: true,
    });
    const beforeMidnight = load('PLN');
    // The first response arrives after midnight.
    jest.advanceTimersByTime(120_000);
    await beforeMidnight;
    await load('UAH');
    expect(fetchRates).toHaveBeenCalledTimes(2);
    expect(createMany.mock.calls.map(([input]) => input.data[0].date)).toEqual([
      new Date('2026-09-14T00:00:00Z'), new Date('2026-09-15T00:00:00Z'),
    ]);
  });

  it('retries a failed account quote only after the cooldown', async () => {
    jest.useFakeTimers();
    const fetchRates = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
    const service = new HistoricalExchangeRateService({} as never);
    const load = () => service.ensureCurrentRates({
      currencies: ['PLN'], signal: new AbortController().signal, shareTable: true,
    });
    await expect(load()).rejects.toThrow('offline');
    await expect(load()).rejects.toThrow('offline');
    expect(fetchRates).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(180_001);
    await expect(load()).rejects.toThrow('offline');
    expect(fetchRates).toHaveBeenCalledTimes(2);
  });

  it('downloads one bounded range and stores the latest published rate for a weekend', async () => {
    const createMany = jest.fn().mockResolvedValue({ count: 2 });
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        base: 'EUR',
        rates: {
          '2025-09-25': { PLN: 4.25, USD: 1.17 },
          '2025-09-26': { PLN: 4.27, USD: 1.18 },
        },
      }),
    } as never);
    const service = new HistoricalExchangeRateService({
      exchangeRate: { createMany },
    } as never);

    await expect(
      service.ensureRates({
        dates: [new Date('2025-09-28T10:00:00.000Z')],
        currencies: ['PLN', 'USD'],
        signal: new AbortController().signal,
      }),
    ).resolves.toBe(2);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/2025-09-21..2025-09-28?');
    expect(createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          baseCurrency: 'EUR',
          targetCurrency: 'PLN',
          rate: 4.27,
          date: new Date('2025-09-26T00:00:00.000Z'),
        }),
        expect.objectContaining({
          baseCurrency: 'EUR',
          targetCurrency: 'USD',
          rate: 1.18,
          date: new Date('2025-09-26T00:00:00.000Z'),
        }),
      ],
      skipDuplicates: true,
    });
  });

  it('does not write partial or invalid provider rates', async () => {
    const createMany = jest.fn();
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        base: 'EUR',
        rates: { '2025-09-26': { PLN: 0, USD: Number.NaN } },
      }),
    } as never);
    const service = new HistoricalExchangeRateService({
      exchangeRate: { createMany },
    } as never);

    await expect(
      service.ensureRates({
        dates: [new Date('2025-09-26T10:00:00.000Z')],
        currencies: ['PLN', 'USD'],
        signal: new AbortController().signal,
      }),
    ).resolves.toBe(0);
    expect(createMany).not.toHaveBeenCalled();
  });

  it('does not write when every provider is unavailable', async () => {
    const createMany = jest.fn();
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue({ ok: false, status: 503 } as never);
    const service = new HistoricalExchangeRateService({
      exchangeRate: { createMany },
    } as never);

    await expect(
      service.ensureRates({
        dates: [new Date('2025-09-26T10:00:00.000Z')],
        currencies: ['PLN', 'USD'],
        signal: new AbortController().signal,
      }),
    ).resolves.toBe(0);
    expect(createMany).not.toHaveBeenCalled();
  });

  it('fills UAH through the official NBU rate when Frankfurter omits it', async () => {
    const createMany = jest.fn().mockResolvedValue({ count: 3 });
    jest.spyOn(global, 'fetch').mockImplementation((input) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url.includes('frankfurter'))
        return Promise.resolve({
          ok: true,
          json: jest.fn().mockResolvedValue({
            base: 'EUR',
            rates: {
              '2026-04-07': { PLN: 4.2753, USD: 1.1557 },
            },
          }),
        } as never);
      return Promise.resolve({
        ok: true,
        json: jest.fn().mockResolvedValue([
          {
            exchangedate: '07.04.2026',
            cc: 'EUR',
            rate_per_unit: 50.321,
          },
        ]),
      } as never);
    });
    const service = new HistoricalExchangeRateService({
      exchangeRate: { createMany },
    } as never);

    await expect(
      service.ensureRates({
        dates: [new Date('2026-04-07T10:00:00.000Z')],
        currencies: ['PLN', 'UAH', 'USD'],
        signal: new AbortController().signal,
      }),
    ).resolves.toBe(3);
    const calls = createMany.mock.calls as unknown as Array<
      [{ data: Array<Record<string, unknown>>; skipDuplicates: boolean }]
    >;
    expect(calls[0][0].skipDuplicates).toBe(true);
    expect(
      calls[0][0].data.find((row) => row.source === 'bank.gov.ua'),
    ).toEqual({
      baseCurrency: 'EUR',
      targetCurrency: 'UAH',
      rate: 50.321,
      date: new Date('2026-04-07T00:00:00.000Z'),
      source: 'bank.gov.ua',
    });
  });
});
