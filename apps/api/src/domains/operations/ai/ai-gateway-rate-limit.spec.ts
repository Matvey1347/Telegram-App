import { HttpException } from '@nestjs/common';
import { AiGateway } from './ai-gateway';
import type { AiExecutionRequest } from './ai-admission.service';

const refusal = () => new HttpException('AI_BUDGET_RATE_LIMITED', 429);
const reached = new Error('ADMITTED');
const request = (mode: 'MANUAL' | 'AUTOMATIC') =>
  ({ userId: 'u', workspaceId: 'w', operationId: '2026-12-23:x', category: 'TELEGRAM_POSTING_TEXT', mode, aiPosting: {} }) as AiExecutionRequest;

function gateway(refusals: number) {
  const release = jest.fn();
  let calls = 0;
  // Ending in `reached` keeps the test on admission: nothing after it matters here.
  const admit = jest.fn(() => Promise.reject(++calls > refusals ? reached : refusal()));
  const service = new AiGateway(
    { require: jest.fn().mockResolvedValue({ workspaceId: 'w' }) } as never,
    { admit } as never,
    { acquire: () => release } as never,
    {} as never,
    {} as never,
    { resolve: jest.fn().mockResolvedValue({}) } as never,
  );
  return { service, admit, release };
}

describe('AiGateway rate limit', () => {
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-23T12:00:00Z') }));
  afterEach(() => jest.useRealTimers());

  it('waits and repeats a background posting request instead of losing the slot', async () => {
    const { service, admit, release } = gateway(3);
    const beforeDispatch = jest.fn().mockResolvedValue(undefined);
    const outcome = expect(service.execute(request('AUTOMATIC'), beforeDispatch)).rejects.toBe(reached);
    await jest.advanceTimersByTimeAsync(15_000);
    await outcome;
    expect(admit).toHaveBeenCalledTimes(4);
    // Capacity is free while waiting, and a stopped run is noticed during the wait.
    expect(release).toHaveBeenCalledTimes(4);
    expect(beforeDispatch).toHaveBeenCalledTimes(3);
  });
  it('gives up after five minutes', async () => {
    const { service, admit } = gateway(Infinity);
    const outcome = expect(service.execute(request('AUTOMATIC'))).rejects.toMatchObject({ status: 429 });
    await jest.advanceTimersByTimeAsync(301_000);
    await outcome;
    expect(admit).toHaveBeenCalledTimes(61);
  });
  it('answers a manual request at once', async () => {
    const { service, admit } = gateway(Infinity);
    await expect(service.execute(request('MANUAL'))).rejects.toMatchObject({ status: 429 });
    expect(admit).toHaveBeenCalledTimes(1);
  });
  it('moves a waiting request to the new UTC day, so admission still accepts its id', async () => {
    jest.setSystemTime(new Date('2026-12-23T23:59:57Z'));
    const ids: string[] = [];
    const admit = jest.fn((incoming: AiExecutionRequest) => {
      ids.push(incoming.operationId);
      return Promise.reject(ids.length > 1 ? reached : refusal());
    });
    const service = new AiGateway(
      { require: jest.fn().mockResolvedValue({ workspaceId: 'w' }) } as never,
      { admit, existingId: jest.fn().mockResolvedValue(null) } as never,
      { acquire: () => jest.fn() } as never,
      {} as never,
      {} as never,
      { resolve: jest.fn().mockResolvedValue({}) } as never,
    );
    const outcome = expect(service.execute(request('AUTOMATIC'))).rejects.toBe(reached);
    await jest.advanceTimersByTimeAsync(5_000);
    await outcome;
    expect(ids).toEqual(['2026-12-23:x', '2026-12-24:x']);
  });
  it('waits without holding the subscription account turn', async () => {
    let held = false;
    const heldWhileWaiting: boolean[] = [];
    const subscription = {
      route: jest.fn().mockResolvedValue({ account: 'a', fallbackToApi: false }),
      withTurn: jest.fn(async (_route: unknown, _request: unknown, work: (turn: unknown) => Promise<unknown>) => {
        held = true;
        try {
          return await work({ ready: true });
        } finally {
          held = false;
        }
      }),
    };
    let calls = 0;
    const admit = jest.fn(() => Promise.reject(++calls > 2 ? reached : refusal()));
    const service = new AiGateway(
      { require: jest.fn().mockResolvedValue({ workspaceId: 'w' }) } as never,
      { admit, existingId: jest.fn().mockResolvedValue(null) } as never,
      { acquire: () => jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      subscription as never,
    );
    const heartbeat = jest.fn(async () => { heldWhileWaiting.push(held); });
    const outcome = expect(
      service.execute({ ...request('AUTOMATIC'), category: 'TELEGRAM_POSTING_TEXT', input: 'x', heartbeat }),
    ).rejects.toBe(reached);
    await jest.advanceTimersByTimeAsync(10_000);
    await outcome;
    expect(subscription.withTurn).toHaveBeenCalledTimes(3);
    expect(heldWhileWaiting).toEqual([false, false]);
  });
  it('counts the account queue wait in the five minutes', async () => {
    const subscription = {
      route: jest.fn().mockResolvedValue({ account: 'a', fallbackToApi: false }),
      withTurn: jest.fn(async (_route: unknown, _request: unknown, work: (turn: unknown) => Promise<unknown>) => {
        await new Promise((resolve) => setTimeout(resolve, 2 * 60_000));
        return work({ ready: true });
      }),
    };
    const service = new AiGateway(
      { require: jest.fn().mockResolvedValue({ workspaceId: 'w' }) } as never,
      { admit: jest.fn(() => Promise.reject(refusal())), existingId: jest.fn().mockResolvedValue(null) } as never,
      { acquire: () => jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      subscription as never,
    );
    const outcome = expect(
      service.execute({ ...request('AUTOMATIC'), input: 'x' }),
    ).rejects.toMatchObject({ status: 429 });
    // First queue wait, then five minutes of retries; the last queue wait may overrun them.
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    await outcome;
    expect(subscription.withTurn).toHaveBeenCalledTimes(4);
  });
});
