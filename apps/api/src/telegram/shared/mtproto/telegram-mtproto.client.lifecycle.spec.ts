import { Api } from 'telegram';
import { TelegramMtprotoClient } from './telegram-mtproto.client';
import {
  closeTelegramMtprotoSession,
  createTelegramMtprotoSession,
} from './telegram-mtproto-session.factory';

jest.mock('./telegram-mtproto-session.factory', () => ({
  createTelegramMtprotoSession: jest.fn(),
  closeTelegramMtprotoSession: jest.fn(),
}));

const connect = jest.mocked(createTelegramMtprotoSession);
const close = jest.mocked(closeTelegramMtprotoSession);

/**
 * Pins the facade lifecycle (connect -> operation -> close) before STRUCT-04
 * moves collaborator wiring into factories. Only the session factory is faked,
 * so every collaborator runs behind the public TelegramMtprotoClient.
 */
describe('TelegramMtprotoClient lifecycle', () => {
  const credentials = { apiId: '1', apiHash: 'hash', session: 'session' };
  const login = { apiId: '1', apiHash: 'hash', tempSession: 'prior' };
  const resumed = {
    apiId: '1',
    apiHash: 'hash',
    session: 'prior',
    localStandUse: 'login',
  };
  const user = new Api.User({ id: 42 as never, firstName: 'Test' });
  const remote = {
    sendCode: jest.fn(),
    signInWithPassword: jest.fn(),
    downloadProfilePhoto: jest.fn(),
    session: { save: jest.fn() },
    getDialogs: jest.fn(),
    getEntity: jest.fn(),
    getInputEntity: jest.fn(),
    getMe: jest.fn(),
    invoke: jest.fn(),
    _getResponseMessage: jest.fn(),
  };
  const timeline: Array<'settled' | 'close'> = [];
  // Every remote call settles a tick later, so closing before it finishes shows.
  const deferred =
    (reply: jest.Mock) =>
    async (...args: unknown[]) => {
      await new Promise(setImmediate);
      try {
        return (await reply(...args)) as unknown;
      } finally {
        timeline.push('settled');
      }
    };
  const transport = {
    session: remote.session,
    _getResponseMessage: remote._getResponseMessage,
    sendCode: deferred(remote.sendCode),
    signInWithPassword: deferred(remote.signInWithPassword),
    downloadProfilePhoto: deferred(remote.downloadProfilePhoto),
    getDialogs: deferred(remote.getDialogs),
    getEntity: deferred(remote.getEntity),
    getInputEntity: deferred(remote.getInputEntity),
    getMe: deferred(remote.getMe),
    invoke: deferred(remote.invoke),
  };
  const publication = {
    ...credentials,
    channelRef: 'channel',
    html: 'Hello',
    imageUrls: [],
  };
  let client: TelegramMtprotoClient;

  const expectConnected = (params: object, signal?: unknown) =>
    expect(connect.mock.calls).toEqual([[params, signal, false, undefined]]);
  /** One close, and only after every remote call has settled. */
  const expectClosedOnce = () => {
    expect(close.mock.calls).toEqual([[transport]]);
    expect(timeline.length).toBeGreaterThan(1);
    expect(timeline.indexOf('close')).toBe(timeline.length - 1);
  };
  const answerProfile = (signInResult?: unknown) =>
    remote.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.auth.SignIn) return signInResult;
      if (request instanceof Api.users.GetFullUser) return { users: [user] };
      if (request instanceof Api.help.GetConfig) return {};
      throw new Error('unexpected request');
    });

  beforeEach(() => {
    jest.resetAllMocks();
    timeline.length = 0;
    connect.mockResolvedValue(transport as never);
    close.mockImplementation(() => {
      timeline.push('close');
      return Promise.resolve();
    });
    remote.session.save.mockReturnValue('saved');
    remote.downloadProfilePhoto.mockResolvedValue(null);
    remote.getEntity.mockResolvedValue({});
    remote.getInputEntity.mockResolvedValue({ name: 'channel-peer' });
    client = new TelegramMtprotoClient();
  });

  describe('login', () => {
    const codeSignIn = () =>
      client.signInWithCode({
        ...login,
        phone: '+123',
        phoneCodeHash: 'code-hash',
        code: '12345',
      });

    it('connects without a session and keeps it temporary after sending the code', async () => {
      remote.sendCode.mockResolvedValue({
        phoneCodeHash: 'code-hash',
        isCodeViaApp: true,
      });

      await expect(
        client.startLogin('1', 'hash', '+123', true),
      ).resolves.toEqual({
        phoneCodeHash: 'code-hash',
        isCodeViaApp: true,
        tempSession: 'saved',
      });
      expect(connect.mock.calls[0]?.[0]).toEqual({
        apiId: '1',
        apiHash: 'hash',
        session: undefined,
        localStandUse: 'login',
      });
      expectClosedOnce();
    });

    it('resumes the temporary session for the code and returns the profile', async () => {
      answerProfile({ user });

      await expect(codeSignIn()).resolves.toMatchObject({
        session: 'saved',
        needsPassword: false,
        me: { id: '42', firstName: 'Test' },
      });
      expectConnected(resumed);
      expectClosedOnce();
    });

    it('keeps the temporary session when a password is required', async () => {
      remote.invoke.mockRejectedValue({
        errorMessage: 'SESSION_PASSWORD_NEEDED',
      });

      await expect(codeSignIn()).resolves.toEqual({
        session: '',
        me: null,
        needsPassword: true,
        tempSession: 'saved',
      });
      expectClosedOnce();
    });

    it('closes the connection when the code is rejected', async () => {
      const error = { errorMessage: 'PHONE_CODE_INVALID' };
      remote.invoke.mockRejectedValue(error);

      await expect(codeSignIn()).rejects.toBe(error);
      expectClosedOnce();
    });

    it('finishes password sign-in on the temporary session', async () => {
      remote.signInWithPassword.mockResolvedValue(user);
      answerProfile();

      await expect(
        client.signInWithPassword({ ...login, password: 'password' }),
      ).resolves.toMatchObject({ session: 'saved', me: { id: '42' } });
      expectConnected(resumed);
      expectClosedOnce();
    });

    it('reads the account profile under an abortable connection', async () => {
      remote.getMe.mockResolvedValue(user);
      answerProfile();

      await expect(client.getMe(credentials)).resolves.toMatchObject({
        id: '42',
        firstName: 'Test',
      });
      expectConnected(credentials, expect.any(AbortSignal));
      expectClosedOnce();
    });
  });

  describe('channels', () => {
    it('returns only administered channels', async () => {
      remote.getDialogs.mockResolvedValue([
        { id: 42, isChannel: true, title: 'News', entity: { creator: true } },
        { id: 43, isChannel: true, title: 'Other', entity: {} },
        { id: 44, isChannel: false, entity: { creator: true } },
      ]);

      await expect(client.getAdminChannels(credentials)).resolves.toMatchObject(
        [{ id: '42', title: 'News', isCreator: true }],
      );
      expectConnected(credentials);
      expectClosedOnce();
    });

    const reads: Array<[string, () => Promise<unknown>]> = [
      ['admin channels', () => client.getAdminChannels(credentials)],
      [
        'invite links',
        () =>
          client.getAllChannelInviteLinks({
            ...credentials,
            channelRef: 'channel',
          }),
      ],
    ];

    it.each(reads)('closes after a failed %s read', async (_, read) => {
      const error = new Error('read failed');
      remote.getDialogs.mockRejectedValue(error);
      remote.getEntity.mockRejectedValue(error);

      await expect(read()).rejects.toBe(error);
      expectClosedOnce();
    });

    it.each(reads)(
      'does not close a %s connection that never opened',
      async (_, read) => {
        const error = new Error('connection failed');
        connect.mockRejectedValue(error);

        await expect(read()).rejects.toBe(error);
        expect(close).not.toHaveBeenCalled();
      },
    );
  });

  describe('publication', () => {
    beforeEach(() => {
      remote.invoke.mockResolvedValue({});
      remote._getResponseMessage.mockReturnValue({ id: 123 });
    });

    it('returns the acknowledged message ID and closes the connection', async () => {
      await expect(client.publishPost(publication)).resolves.toEqual(['123']);
      // Only credentials reach the session factory, never the post itself.
      expectConnected(credentials, expect.any(AbortSignal));
      const sent = remote.invoke.mock.calls as unknown[][];
      expect(sent).toEqual([[expect.any(Api.messages.SendMessage)]]);
      expect(sent[0]?.[0]).toMatchObject({
        peer: { name: 'channel-peer' },
        message: 'Hello',
      });
      expectClosedOnce();
    });

    it('does not hold the send outcome while the connection is closing', async () => {
      close.mockImplementation(() => {
        timeline.push('close');
        return new Promise<void>(() => undefined);
      });

      await expect(client.publishPost(publication)).resolves.toEqual(['123']);
      expectClosedOnce();
    });

    it('surfaces a send failure after one attempt and closes the connection', async () => {
      const error = new Error('send failed');
      remote.invoke.mockRejectedValue(error);

      await expect(client.publishPost(publication)).rejects.toBe(error);
      expect(remote.invoke).toHaveBeenCalledTimes(1);
      expectClosedOnce();
    });

    it('closes after deleting published messages', async () => {
      await client.deletePublishedMessages({
        ...credentials,
        channelRef: 'channel',
        messageIds: ['123'],
      });

      const sent = remote.invoke.mock.calls as unknown[][];
      expect(sent).toEqual([[expect.any(Api.channels.DeleteMessages)]]);
      expect(sent[0]?.[0]).toMatchObject({ id: [123] });
      expectClosedOnce();
    });
  });
});
