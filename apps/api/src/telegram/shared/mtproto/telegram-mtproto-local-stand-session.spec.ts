import { Api, TelegramClient } from 'telegram';
import { returnBigInt } from 'telegram/Helpers';
import { TelegramCrmMtprotoAdapter } from './telegram-crm-mtproto.adapter';
import { TelegramMtprotoClient } from './telegram-mtproto.client';
import {
  closeTelegramMtprotoSession,
  createTelegramMtprotoSession,
} from './telegram-mtproto-session.factory';

jest.mock('telegram', () => ({
  ...jest.requireActual<typeof import('telegram')>('telegram'),
  TelegramClient: jest.fn(),
}));
jest.mock('telegram/sessions', () => ({ StringSession: jest.fn() }));

const OWNER = '7700000001';
const CLOSED = 'TELEGRAM_TRANSPORT_DISABLED';
const stand = {
  TELEGRAM_TRANSPORT_DISABLED: 'true',
  NODE_ENV: 'development',
  DATABASE_ENV: 'local',
  DATABASE_URL: 'postgresql://localhost:5432/stand',
  TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: OWNER,
};
const keys = [...Object.keys(stand), 'RAILWAY_ENVIRONMENT'];
const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
function environment(values: Record<string, string | undefined>) {
  for (const key of keys) {
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
  }
}

let sessionNumber = 0;
const credentials = () => ({
  apiId: '1',
  apiHash: 'hash',
  session: `local-stand-session-${++sessionNumber}`,
});

function physicalClient(self = OWNER) {
  const invoke = jest.fn(async (request: { className: string }) =>
    request.className === 'users.GetUsers'
      ? [{ id: returnBigInt(self) }]
      : { ok: true },
  );
  const physical = {
    connect: jest.fn().mockResolvedValue(true),
    destroy: jest.fn().mockResolvedValue(undefined),
    disconnect: jest.fn().mockResolvedValue(undefined),
    addEventHandler: jest.fn(),
    removeEventHandler: jest.fn(),
    invoke,
    invokeWithSender: invoke,
    physicalInvoke: invoke,
  };
  jest.mocked(TelegramClient).mockImplementation(() => physical as never);
  return physical;
}

describe('MTProto sessions of a local stand', () => {
  beforeEach(() => jest.mocked(TelegramClient).mockReset());
  afterEach(() => environment(original));

  it('opens a listed account for CRM reading and keeps every write closed', async () => {
    environment(stand);
    const physical = physicalClient();
    const handle = await new TelegramCrmMtprotoAdapter().open({
      ...credentials(),
      accountId: 'account',
    });
    const client = (handle as unknown as { client: TelegramClient }).client;
    await expect(
      client.invoke(new Api.messages.GetDialogFilters()),
    ).resolves.toEqual({ ok: true });
    await expect(
      client.invoke({ className: 'messages.SendMessage' } as never),
    ).rejects.toThrow(CLOSED);
    await expect(
      client.invoke({ className: 'messages.ReadHistory' } as never),
    ).rejects.toThrow(CLOSED);
    expect(
      physical.physicalInvoke.mock.calls.map(([request]) => request.className),
    ).toEqual(['users.GetUsers', 'messages.GetDialogFilters']);
    await closeTelegramMtprotoSession(client);
  });

  it('closes the connection of an account that is not listed', async () => {
    environment(stand);
    const physical = physicalClient('7700000009');
    await expect(
      createTelegramMtprotoSession({
        ...credentials(),
        localStandUse: 'crm-read',
      }),
    ).rejects.toThrow(CLOSED);
    expect(physical.destroy).toHaveBeenCalled();
  });

  it('never connects for publication, the schedule, autopilot sources or channel reads, even for a listed account', async () => {
    environment(stand);
    physicalClient();
    const telegram = new TelegramMtprotoClient();
    const account = credentials();
    const channel = { channelRef: '@channel', messageIds: ['1'] };
    const attempts: Array<() => Promise<unknown>> = [
      () => telegram.createClient(account),
      () => telegram.createClient(account, undefined, true),
      () =>
        telegram.publishPost({ ...account, ...channel, text: 'post' } as never),
      () =>
        telegram.editPostText({
          ...account,
          ...channel,
          text: 'post',
        } as never),
      () =>
        telegram.editScheduledMessagesDate({
          ...account,
          ...channel,
          scheduleAt: new Date(),
          instants: [new Date()],
        } as never),
      () => telegram.deleteScheduledPost({ ...account, ...channel }),
      () => telegram.deletePublishedMessages({ ...account, ...channel }),
      () => telegram.getScheduledHistory({ ...account, ...channel } as never),
      () => telegram.getAdminChannels(account),
      () => telegram.getAccountProfile(account),
      () =>
        telegram.joinPrivateChannelByInvite({
          ...account,
          inviteLink: 'https://t.me/+x',
        } as never),
    ];
    for (const attempt of attempts)
      await expect(Promise.resolve().then(attempt)).rejects.toThrow(CLOSED);
    expect(TelegramClient).not.toHaveBeenCalled();
  });

  it('refuses everything when the list is empty', async () => {
    environment({ ...stand, TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: '' });
    physicalClient();
    for (const localStandUse of ['login', 'crm-read'] as const)
      await expect(
        createTelegramMtprotoSession({ ...credentials(), localStandUse }),
      ).rejects.toThrow(CLOSED);
    expect(TelegramClient).not.toHaveBeenCalled();
  });

  it('leaves a server untouched: no extra request, and writes pass as before', async () => {
    environment({
      ...stand,
      TELEGRAM_TRANSPORT_DISABLED: undefined,
      NODE_ENV: 'production',
      RAILWAY_ENVIRONMENT: 'production',
    });
    const physical = physicalClient();
    for (const localStandUse of [undefined, 'login', 'crm-read'] as const) {
      const client = await createTelegramMtprotoSession({
        ...credentials(),
        localStandUse,
      });
      await expect(
        client.invoke({ className: 'messages.SendMessage' } as never),
      ).resolves.toEqual({ ok: true });
      await closeTelegramMtprotoSession(client);
    }
    // No identity request, no refusal: only what the caller itself sent.
    expect(
      physical.physicalInvoke.mock.calls.map(([request]) => request.className),
    ).toEqual(Array(3).fill('messages.SendMessage'));
  });

  it('refuses a server whose transport is closed, as before', async () => {
    environment({
      ...stand,
      NODE_ENV: 'production',
      RAILWAY_ENVIRONMENT: 'production',
    });
    physicalClient();
    await expect(
      createTelegramMtprotoSession({
        ...credentials(),
        localStandUse: 'crm-read',
      }),
    ).rejects.toThrow(CLOSED);
    expect(TelegramClient).not.toHaveBeenCalled();
  });
});
