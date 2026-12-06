import { Api, type TelegramClient } from 'telegram';
import { returnBigInt } from 'telegram/Helpers';
import { TelegramMtprotoClient } from './telegram-mtproto.client';
import { readTelegramNativeScheduleLineage } from './telegram-native-schedule-lineage';

const peer = new Api.InputPeerChannel({
  channelId: returnBigInt(4201),
  accessHash: returnBigInt(13),
});
const channel = new Api.PeerChannel({ channelId: peer.channelId });
const checkpoint = { pts: 20, qts: 0, date: 1_800_000_000, seq: 2 };
const state = new Api.updates.State({
  ...checkpoint,
  pts: 21,
  date: checkpoint.date + 10,
  unreadCount: 0,
});
const ids = ['301', '305'];
const publishedIds = ['851', '859'];
const consumed = (
  messages: number[],
  sentMessages?: number[],
  peer = channel,
) => new Api.UpdateDeleteScheduledMessages({ peer, messages, sentMessages });
const differenceData = (otherUpdates: Api.TypeUpdate[]) => ({
  otherUpdates,
  newMessages: [],
  newEncryptedMessages: [],
  chats: [],
  users: [],
});
const difference = (...updates: Api.TypeUpdate[]) =>
  new Api.updates.Difference({ ...differenceData(updates), state });
const partial = (...updates: Api.TypeUpdate[]) =>
  new Api.updates.DifferenceSlice({
    ...differenceData(updates),
    intermediateState: state,
  });
function reader(...responses: Api.updates.TypeDifference[]) {
  const invoke = jest
    .fn<
      Promise<Api.updates.TypeDifference | undefined>,
      [Api.updates.GetDifference]
    >()
    .mockImplementation(() => Promise.resolve(responses.shift()));
  const client = { invoke } as unknown as Pick<TelegramClient, 'invoke'>;
  return {
    invoke,
    read: () =>
      readTelegramNativeScheduleLineage(client, {
        checkpoint,
        peer,
        scheduledMessageIds: ids,
      }),
  };
}

describe('native scheduled-to-published identity evidence', () => {
  it('preserves queue order across positive updates in multiple difference pages', async () => {
    const remote = reader(
      partial(consumed([305], [859])),
      difference(consumed([301], [851])),
    );
    await expect(remote.read()).resolves.toEqual(publishedIds);
    expect(remote.invoke).toHaveBeenCalledTimes(2);
    expect(remote.invoke.mock.calls[0][0]).toMatchObject({
      pts: checkpoint.pts,
      qts: checkpoint.qts,
      date: checkpoint.date,
      ptsLimit: 500,
    });
    expect(remote.invoke.mock.calls[1][0]).toMatchObject({
      pts: state.pts,
      date: state.date,
    });
  });

  it.each([
    difference(consumed([301, 305])),
    difference(consumed([301, 305], [851])),
    difference(consumed([301, 305], [851, 0])),
    difference(consumed([301, 305], [851, 851])),
    difference(consumed([301, 305], [851, 859]), consumed([301], [860])),
    difference(
      consumed(
        [301, 305],
        [851, 859],
        new Api.PeerChannel({ channelId: returnBigInt(4202) }),
      ),
    ),
    difference(consumed([301], [851])),
    new Api.updates.DifferenceTooLong({ pts: 4000 }),
    new Api.updates.DifferenceEmpty({ date: state.date, seq: state.seq }),
  ])(
    'returns no proof for a missing, foreign, conflicting or incomplete update (%#)',
    async (response) => {
      await expect(reader(response).read()).resolves.toBeNull();
    },
  );

  it('bounds a stalled difference and never invents a mapping from an empty page', async () => {
    const remote = reader(
      partial(consumed([305], [859])),
      partial(consumed([305], [859])),
    );
    await expect(remote.read()).resolves.toBeNull();
    expect(remote.invoke).toHaveBeenCalledTimes(2);
  });

  function transport(messages: Api.TypeMessage[]) {
    const client = new TelegramMtprotoClient();
    const getMe = jest.fn().mockResolvedValue({ id: 44 });
    const getMessages = jest.fn().mockResolvedValue(messages);
    const invoke = jest
      .fn()
      .mockResolvedValue(difference(consumed([301, 305], [851, 859])));
    jest
      .spyOn(client as never, 'createClient' as never)
      .mockResolvedValue({ getMe, getMessages, invoke } as never);
    jest
      .spyOn(client as never, 'closeClient' as never)
      .mockResolvedValue(undefined as never);
    const resolve = jest
      .spyOn(client as never, 'resolveStoredChannel' as never)
      .mockResolvedValue({
        entity: { id: peer.channelId },
        peer,
      } as never);
    return { client, invoke, getMessages, getMe, resolve };
  }

  const message = (id: number, peerId = channel) =>
    new Api.Message({
      id,
      peerId,
      date: state.date,
      message: 'Fixture publication',
    });
  const input = {
    apiId: '1',
    apiHash: 'fixture',
    session: 'fixture',
    channel: { telegramChatId: '-1004201' },
    expectedTelegramUserId: '44',
    checkpoint,
    scheduledMessageIds: ids,
  };

  it('reads the exact positive published IDs under the pinned sender and channel', async () => {
    const remote = transport([message(859), message(851)]);
    const result =
      await remote.client.getNativeSchedulePublishedMessages(input);
    expect(result?.map(({ id }) => id)).toEqual(publishedIds);
    expect(remote.getMessages).toHaveBeenCalledWith(expect.anything(), {
      ids: [851, 859],
    });
    expect(remote.resolve).toHaveBeenCalledWith(
      expect.anything(),
      input.channel,
      true,
    );
  });

  it('rejects partial direct read or a different peer even with a complete mapping', async () => {
    await expect(
      transport([message(851)]).client.getNativeSchedulePublishedMessages(
        input,
      ),
    ).resolves.toBeNull();
    const foreignChannel = new Api.PeerChannel({
      channelId: returnBigInt(4202),
    });
    await expect(
      transport([
        message(851),
        message(859, foreignChannel),
      ]).client.getNativeSchedulePublishedMessages(input),
    ).resolves.toBeNull();
  });

  it('rejects a different authorized sender before querying update history', async () => {
    const remote = transport([]);
    remote.getMe.mockResolvedValue({ id: 45 });
    await expect(
      remote.client.getNativeSchedulePublishedMessages(input),
    ).rejects.toThrow('original sender');
    expect(remote.invoke).not.toHaveBeenCalled();
    expect(remote.getMessages).not.toHaveBeenCalled();
  });
});
