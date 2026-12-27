import { Api, TelegramClient } from 'telegram';
import { CustomFile } from 'telegram/client/uploads';
import { AuthKey } from 'telegram/crypto/AuthKey';
import { Logger, LogLevel } from 'telegram/extensions/Logger';
import { returnBigInt } from 'telegram/Helpers';
import { MTProtoSender, SenderSlot } from 'telegram/network';
import { StringSession } from 'telegram/sessions';
import {
  restrictTelegramMtprotoToLocalStand,
  telegramMtprotoLocalStandAccess,
} from './telegram-mtproto-local-readonly';

const OWNER = '7700000001';
const CLOSED = 'TELEGRAM_TRANSPORT_DISABLED';
const stand = {
  TELEGRAM_TRANSPORT_DISABLED: 'true',
  NODE_ENV: 'development',
  DATABASE_ENV: 'local',
  DATABASE_URL: 'postgresql://localhost:5432/stand',
  TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: OWNER,
};
type Queue = { _queued: Array<{ request: { className: string } }> };
const silent = () => new Logger(LogLevel.NONE);
const realClient = () =>
  new TelegramClient(new StringSession(''), 1, 'hash', {
    baseLogger: silent(),
  });
/** A real sender that is never connected: what it would transmit stays in its queue. */
const realSender = (client: TelegramClient) =>
  new MTProtoSender(new AuthKey(), {
    logger: silent(),
    dcId: 2,
    retries: 1,
    delay: 0,
    autoReconnect: false,
    connectTimeout: 1,
    client,
    securityChecks: true,
    isMainSender: false,
  } as never);
const queued = (sender: MTProtoSender) =>
  (sender as unknown as Queue)._queued.map((state) => state.request.className);

/** A real teleproto client and real senders; only the network connection is left out. */
async function standClient() {
  const client = realClient();
  jest
    .spyOn(client, 'invoke')
    .mockResolvedValueOnce([{ id: returnBigInt(OWNER) }] as never);
  await restrictTelegramMtprotoToLocalStand(
    client,
    telegramMtprotoLocalStandAccess('crm-read', stand)!,
  )();
  const media = realSender(client);
  jest
    .spyOn(SenderSlot.prototype, 'ensureConnected')
    .mockResolvedValue(media as never);
  return { client, media };
}

const message = () =>
  new Api.messages.SendMessage({
    peer: new Api.InputPeerSelf(),
    message: 'text',
    randomId: returnBigInt(1),
  });

describe('MTProto transport of a local stand, with the real teleproto', () => {
  afterEach(() => jest.restoreAllMocks());

  it('refuses a file upload before a single part is queued', async () => {
    const { client, media } = await standClient();
    await expect(
      client.uploadFile({
        file: new CustomFile('a.txt', 4, '', Buffer.from('file')),
        workers: 1,
      }),
    ).rejects.toThrow(CLOSED);
    expect(queued(media)).toEqual([]);
  });

  it('refuses a write sent through any sender', async () => {
    const { client, media } = await standClient();
    await expect(media.send(message())).rejects.toThrow(CLOSED);
    await expect(client.invokeWithSender(message(), media)).rejects.toThrow(
      CLOSED,
    );
    await expect(
      client.api.messages.sendMessage({ peer: 'me', message: 'text' }),
    ).rejects.toThrow(CLOSED);
    // A sender of a client the stand never restricted sends nothing either.
    const stranger = realSender(realClient());
    await expect(stranger.send(new Api.updates.GetState())).rejects.toThrow(
      CLOSED,
    );
    expect(queued(media)).toEqual([]);
    expect(queued(stranger)).toEqual([]);
  });

  it('lets a read and the connection upkeep into the queue', async () => {
    const { media } = await standClient();
    for (const request of [
      new Api.updates.GetState(),
      new Api.PingDelayDisconnect({
        pingId: returnBigInt(1),
        disconnectDelay: 1,
      }),
    ])
      // Never answered: there is no connection.
      void Promise.resolve(media.send(request)).catch(() => undefined);
    expect(queued(media)).toHaveLength(2);
  });
});
