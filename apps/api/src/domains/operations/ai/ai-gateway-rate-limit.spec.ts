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
  beforeEach(() => jest.useFakeTimers());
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
});
