import { Api } from 'telegram';
import { returnBigInt } from 'telegram/Helpers';
import { TelegramMtprotoBroadcastStatistics } from './telegram-mtproto-broadcast-statistics';

function setup() {
  const fake = {
    getMe: jest.fn().mockResolvedValue({ id: returnBigInt('301') }),
    invoke: jest.fn(),
  };
  const entity = new Api.Channel({
    id: returnBigInt('401'),
    accessHash: returnBigInt('501'),
    title: 'Fixture',
    photo: new Api.ChatPhotoEmpty(),
    date: 0,
    broadcast: true,
  });
  const context = {
    createClient: jest.fn().mockResolvedValue(fake),
    closeClient: jest.fn().mockResolvedValue(undefined),
    resolveStoredChannel: jest.fn().mockResolvedValue({ entity }),
    withTimeout: <T>(promise: Promise<T>) => promise,
    getErrorProperty: (error: object, key: string) =>
      (error as Record<string, unknown>)[key],
    getTelegramErrorCode: (error: unknown) =>
      error instanceof Error ? error.message : 'UNKNOWN',
    toFiniteNumber: (raw: unknown) =>
      typeof raw === 'number' && Number.isFinite(raw) ? raw : null,
    toJsonSafe: (raw: unknown) => raw,
    toTelegramDate: (value: number) => new Date(value),
    telegramMetadataTimeoutMs: 10_000,
    telegramResolveTimeoutMs: 10_000,
  };
  const service = new TelegramMtprotoBroadcastStatistics(context as never);
  const params = {
    apiId: '1',
    apiHash: 'fixture',
    session: 'fixture',
    channel: { telegramChatId: '401' },
    expectedTelegramUserId: '301',
    readOnly: true,
  };
  return { service, params, fake, context };
}

describe('read-only MTProto broadcast statistics', () => {
  it('fails closed before resolving a channel if the authenticated account differs', async () => {
    const h = setup();
    h.fake.getMe.mockResolvedValue({ id: returnBigInt('777') });
    await expect(h.service.getBroadcastStats(h.params)).rejects.toThrow(
      'no longer identifies',
    );
    expect(h.context.resolveStoredChannel).not.toHaveBeenCalled();
    expect(h.fake.invoke).not.toHaveBeenCalled();
    expect(h.context.closeClient).toHaveBeenCalledTimes(1);
  });

  it('propagates DC lookup FloodWait without sending another stats request', async () => {
    const h = setup();
    h.fake.invoke.mockRejectedValue(new Error('FLOOD_WAIT_600'));
    const result = await h.service.getBroadcastStats(h.params);
    expect(result.normalized).toMatchObject({
      status: 'flood_wait',
      floodWaitSeconds: 600,
    });
    expect(h.context.resolveStoredChannel).toHaveBeenCalledWith(
      h.fake,
      h.params.channel,
      true,
      true,
      false,
    );
    expect(h.fake.invoke).toHaveBeenCalledTimes(1);
  });

  it('stops loading remaining graphs when the first async graph is rate limited', async () => {
    const h = setup();
    h.fake.invoke
      .mockResolvedValueOnce({ fullChat: { statsDc: 2 } })
      .mockResolvedValueOnce({
        followersGraph: new Api.StatsGraphAsync({ token: 'fixture-a' }),
        growthGraph: new Api.StatsGraphAsync({ token: 'fixture-b' }),
      })
      .mockRejectedValueOnce(new Error('FLOOD_WAIT_600'));
    const result = await h.service.getBroadcastStats(h.params);
    expect(result.normalized).toMatchObject({
      status: 'flood_wait',
      floodWaitSeconds: 600,
    });
    expect(h.fake.invoke).toHaveBeenCalledTimes(3);
    const graph = (
      h.fake.invoke.mock.calls as Array<[unknown]>
    )[2][0] as Api.stats.LoadAsyncGraph;
    expect(graph).toBeInstanceOf(Api.stats.LoadAsyncGraph);
    expect(graph.token).toBe('fixture-a');
  });
});
