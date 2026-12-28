import {
  withTelegramPublicationDeadline,
  withTelegramReadDeadline,
} from './telegram-publication-deadline';
import { withSharedTelegramReadDeadline } from './telegram-shared-read-deadline';
import { Api, TelegramClient } from 'telegram';
import { returnBigInt } from 'telegram/Helpers';
import { TelegramMtprotoClient } from './telegram-mtproto.client';
import { ChannelAvatarPhotoService } from '../emoji/channel-avatar-photo.service';
import { TelegramCrmMtprotoAdapter } from './telegram-crm-mtproto.adapter';
import {
  createTelegramMtprotoSession,
  closeTelegramMtprotoSession,
} from './telegram-mtproto-session.factory';

jest.mock('telegram', () => ({
  ...jest.requireActual<typeof import('telegram')>('telegram'),
  TelegramClient: jest.fn(),
}));
jest.mock('telegram/sessions', () => ({ StringSession: jest.fn() }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function fakeClient() {
  const physical = {
    connect: jest.fn().mockResolvedValue(true),
    destroy: jest.fn().mockResolvedValue(undefined),
    disconnect: jest.fn().mockResolvedValue(undefined),
    onError: undefined as ((error: Error) => Promise<void>) | undefined,
    handlers: [] as unknown[],
    addEventHandler(this: { handlers: unknown[] }, handler: unknown) {
      this.handlers.push(handler);
    },
    removeEventHandler(this: { handlers: unknown[] }, handler: unknown) {
      this.handlers = this.handlers.filter((value) => value !== handler);
    },
    getMessages: jest.fn().mockResolvedValue([{ id: 1 }]),
    getEntity: jest.fn(),
    downloadProfilePhoto: jest.fn(),
    getInputEntity: jest.fn().mockResolvedValue({}),
    invoke: jest.fn(),
    getMe: jest.fn(),
  };
  // Match GramJS: onError is setter-only, so reading it cannot notify CRM.
  let errorHandler: ((error: Error) => Promise<void>) | undefined;
  Object.defineProperty(physical, 'onError', {
    set: (handler: (error: Error) => Promise<void>) => {
      errorHandler = handler;
    },
  });
  Object.defineProperty(physical, 'errorHandler', { get: () => errorHandler });
  return physical;
}
const config = (session: string) => ({
  apiId: '123',
  apiHash: 'hash',
  session,
});

describe('MTProto factory shared physical connection', () => {
  it('keeps publication connected when an avatar read expires after a slow connection', async () => {
    jest.useFakeTimers();
    try {
      const physical = fakeClient();
      const connected = deferred<boolean>();
      const lookup = deferred<never>();
      const send = deferred<string>();
      physical.connect.mockReturnValue(connected.promise);
      physical.invoke.mockReturnValue(send.promise);
      physical.downloadProfilePhoto.mockReturnValue(new Promise(() => undefined));
      jest.mocked(TelegramClient).mockImplementationOnce(() => physical as never);
      const credentials = config('avatar-read-with-publication');
      const telegram = new TelegramMtprotoClient();
      jest.spyOn(telegram, 'resolveStoredChannel').mockReturnValue(lookup.promise);
      const avatar = new ChannelAvatarPhotoService(telegram).download(credentials, {
        username: null, telegramChatId: '123', telegramAccessHash: null, inviteLink: null,
      });
      const rejected = expect(avatar).rejects.toThrow('timed out');
      const publisherPromise = createTelegramMtprotoSession(credentials);
      await jest.advanceTimersByTimeAsync(20_000);
      connected.resolve(true);
      const publisher = await publisherPromise;
      const publishing = publisher.invoke({} as never);
      await jest.advanceTimersByTimeAsync(35_000);
      lookup.resolve({ entity: {} } as never);
      await jest.advanceTimersByTimeAsync(5_001);
      await rejected;
      expect(physical.destroy).not.toHaveBeenCalled();
      send.resolve('published');
      await expect(publishing).resolves.toBe('published');
      await closeTelegramMtprotoSession(publisher);
    } finally { jest.useRealTimers(); }
  });
  it('keeps publication connected when a bounded background read times out', async () => {
    jest.useFakeTimers();
    try {
      const physical = fakeClient();
      const send = deferred<string>();
      physical.invoke.mockReturnValue(send.promise);
      jest
        .mocked(TelegramClient)
        .mockImplementationOnce(() => physical as never);
      const credentials = config('bounded-read-with-publication');
      const publisher = await createTelegramMtprotoSession(credentials);
      const publishing = publisher.invoke({} as never);
      const started = deferred<void>();
      const read = withTelegramReadDeadline({
        timeoutMs: 1_000,
        label: 'background read',
        create: (signal) => createTelegramMtprotoSession(credentials, signal),
        close: closeTelegramMtprotoSession,
        run: () => {
          started.resolve();
          return new Promise<never>(() => undefined);
        },
      });
      const rejected = expect(read).rejects.toThrow('timed out');
      await started.promise;
      await jest.advanceTimersByTimeAsync(1_000);
      await rejected;
      expect(physical.destroy).not.toHaveBeenCalled();
      send.resolve('published');
      await expect(publishing).resolves.toBe('published');
      await closeTelegramMtprotoSession(publisher);
      expect(physical.destroy).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
  it('does not occupy or cool down the invite read slot when media stalls', async () => {
    jest.useFakeTimers();
    try {
      const telegram = new TelegramMtprotoClient();
      jest.spyOn(telegram as never, 'createClient').mockResolvedValue({
        getEntity: jest.fn().mockResolvedValue({}),
        getMessages: jest.fn(() => new Promise(() => {})),
      } as never);
      jest
        .spyOn(telegram as never, 'closeClient')
        .mockResolvedValue(undefined as never);
      const session = 'isolated-media-invite';
      const media = telegram.downloadChannelMessagesMedia({
        ...config(session),
        channelRef: '@example',
        messageIds: ['1'],
        allowPartial: true,
      });
      const invite = () =>
        withSharedTelegramReadDeadline({
          key: session,
          timeoutMs: 60_000,
          label: 'invite read',
          create: () => Promise.resolve({}),
          close: () => Promise.resolve(),
          run: () => Promise.resolve('links'),
        });
      await expect(invite()).resolves.toBe('links');
      await jest.advanceTimersByTimeAsync(180_000);
      await expect(media).resolves.toEqual([]);
      await expect(invite()).resolves.toBe('links');
    } finally {
      jest.useRealTimers();
    }
  });
  it('lets a publication finish while a stalled media reader releases its borrower', async () => {
    jest.useFakeTimers();
    try {
      const physical = fakeClient();
      physical.getEntity.mockResolvedValue({});
      physical.getMessages.mockReturnValue(new Promise(() => undefined));
      const send = deferred<string>();
      physical.invoke.mockReturnValue(send.promise);
      jest
        .mocked(TelegramClient)
        .mockImplementationOnce(() => physical as never);
      const credentials = config('stalled-media-with-publication');
      const publisher = await createTelegramMtprotoSession(credentials);
      const publishing = publisher.invoke({} as never);
      const read = new TelegramMtprotoClient().downloadChannelMessagesMedia({
        ...credentials,
        allowPartial: true,
        channelRef: '@example',
        messageIds: ['1'],
      });
      await jest.advanceTimersByTimeAsync(180_000);
      expect(await read).toEqual([]);
      expect(physical.destroy).not.toHaveBeenCalled();
      send.resolve('published');
      await expect(publishing).resolves.toBe('published');
      await closeTelegramMtprotoSession(publisher);
      expect(physical.destroy).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('releases a stalled invite discovery borrower when its deadline expires', async () => {
    jest.useFakeTimers();
    const physical = fakeClient();
    const stalled = deferred<unknown>();
    physical.getEntity.mockReturnValue(stalled.promise);
    const isolated = fakeClient();
    jest
      .mocked(TelegramClient)
      .mockImplementationOnce(() => physical as never)
      .mockImplementationOnce(() => isolated as never);
    const telegram = new TelegramMtprotoClient();
    const credentials = config('stalled-discovery-release');
    const read = telegram.getAllChannelInviteLinks({
      ...credentials,
      channelRef: '@example',
      sharedInviteRead: true,
    });
    const result = expect(read).rejects.toThrow('timed out');
    await jest.advanceTimersByTimeAsync(60_000);
    await result;
    expect(physical.destroy).toHaveBeenCalledTimes(1);
    const beforeDelete = jest
      .fn()
      .mockRejectedValue(new Error('fence reached'));
    await expect(
      telegram.deleteScheduledPost({
        ...credentials,
        channelRef: '@example',
        messageIds: ['1'],
        beforeDelete,
      }),
    ).rejects.toThrow('fence reached');
    expect(beforeDelete).toHaveBeenCalledTimes(1);
    stalled.resolve(null);
    jest.useRealTimers();
  });

  it('releases a stalled read of one tracked link so a cancellation can run', async () => {
    jest.useFakeTimers();
    const physical = fakeClient();
    physical.getEntity.mockReturnValue(new Promise(() => undefined));
    physical.getInputEntity.mockReturnValue(new Promise(() => undefined));
    const isolated = fakeClient();
    jest
      .mocked(TelegramClient)
      .mockImplementationOnce(() => physical as never)
      .mockImplementationOnce(() => isolated as never);
    const telegram = new TelegramMtprotoClient();
    const credentials = config('stalled-tracked-link');
    const read = expect(
      telegram.getChannelInviteLink({
        ...credentials,
        channel: { username: 'example' },
        inviteLink: 'https://t.me/+abcdefghijk',
        sharedInviteRead: true,
      }),
    ).rejects.toThrow('timed out');
    await jest.advanceTimersByTimeAsync(30_000);
    await read;
    const beforeDelete = jest
      .fn()
      .mockRejectedValue(new Error('fence reached'));
    await expect(
      telegram.deleteScheduledPost({
        ...credentials,
        channelRef: '@example',
        messageIds: ['1'],
        beforeDelete,
      }),
    ).rejects.toThrow('fence reached');
    jest.useRealTimers();
  });

  it('queues a second invite read of the account behind the first', async () => {
    jest.useFakeTimers();
    const first = deferred<string>();
    const input = {
      key: 'queued-read',
      timeoutMs: 60_000,
      waitMs: 70_000,
      label: 'read',
      create: async () => ({}),
      close: async () => undefined,
    };
    const one = withSharedTelegramReadDeadline({
      ...input,
      run: () => first.promise,
    });
    const run = jest.fn(async () => 'two');
    const two = withSharedTelegramReadDeadline({ ...input, run });
    await jest.advanceTimersByTimeAsync(1_000);
    expect(run).not.toHaveBeenCalled();
    first.resolve('one');
    await jest.advanceTimersByTimeAsync(200);
    await expect(one).resolves.toBe('one');
    await expect(two).resolves.toBe('two');
    jest.useRealTimers();
  });

  it('keeps already read invite links when a later page hits FLOOD_WAIT', async () => {
    const physical = fakeClient();
    const self = new Api.User({ id: returnBigInt(101), self: true });
    const channel = new Api.Channel({
      id: returnBigInt(1),
      title: 'Channel',
      photo: new Api.ChatPhotoEmpty(),
      date: 0,
      adminRights: new Api.ChatAdminRights({ inviteUsers: true }),
    });
    physical.getEntity.mockResolvedValue(channel);
    physical.getMe.mockResolvedValue(self);
    physical.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.GetAdminsWithInvites)
        return Promise.reject(
          Object.assign(new Error('CHAT_ADMIN_REQUIRED'), {
            errorMessage: 'CHAT_ADMIN_REQUIRED',
          }),
        );
      if (request instanceof Api.messages.GetExportedChatInvites) {
        if (request.revoked) return Promise.reject(new Error('FLOOD_WAIT_30'));
        return Promise.resolve({
          invites: [
            {
              link: 'https://t.me/+first',
              adminId: '101',
              date: 1700000000,
              usage: 2,
            },
          ],
          users: [],
          count: 1,
        });
      }
      return Promise.resolve({ users: [], participants: [], count: 0 });
    });
    jest.mocked(TelegramClient).mockImplementation(() => physical as never);
    const result = await new TelegramMtprotoClient().getAllChannelInviteLinks({
      ...config('partial-invite-flood'),
      channelRef: '@example',
      sharedInviteRead: true,
    });
    expect(result.links.map((link) => link.url)).toContain(
      'https://t.me/+first',
    );
    expect(result.warnings.join(' ')).toContain('FLOOD_WAIT_30');
  });

  it('returns completed invite links if a subsequent page stalls', async () => {
    jest.useFakeTimers();
    const physical = fakeClient();
    const stalled = deferred<unknown>();
    physical.getEntity.mockResolvedValue(
      new Api.Channel({
        id: returnBigInt(1),
        title: 'Channel',
        photo: new Api.ChatPhotoEmpty(),
        date: 0,
        adminRights: new Api.ChatAdminRights({ inviteUsers: true }),
      }),
    );
    physical.getMe.mockResolvedValue(
      new Api.User({ id: returnBigInt(101), self: true }),
    );
    physical.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.GetAdminsWithInvites)
        return Promise.reject(
          Object.assign(new Error('CHAT_ADMIN_REQUIRED'), {
            errorMessage: 'CHAT_ADMIN_REQUIRED',
          }),
        );
      if (request instanceof Api.messages.GetExportedChatInvites) {
        if (request.revoked) return stalled.promise;
        return Promise.resolve({
          invites: [
            {
              link: 'https://t.me/+kept',
              adminId: '101',
              date: 1700000000,
              usage: 2,
            },
          ],
          users: [],
          count: 1,
        });
      }
      return Promise.resolve({ users: [], participants: [], count: 0 });
    });
    jest.mocked(TelegramClient).mockImplementation(() => physical as never);
    const read = new TelegramMtprotoClient().getAllChannelInviteLinks({
      ...config('partial-invite-timeout'),
      channelRef: '@example',
      sharedInviteRead: true,
    });
    await jest.advanceTimersByTimeAsync(60_000);
    const result = await read;
    expect(result.links.map((link) => link.url)).toContain(
      'https://t.me/+kept',
    );
    expect(result.warnings.length).toBeGreaterThan(0);
    stalled.resolve({ invites: [], users: [], count: 0 });
    jest.useRealTimers();
  });

  it('returns a partial discovery result when several pages exceed the overall deadline', async () => {
    jest.useFakeTimers();
    const physical = fakeClient();
    physical.getEntity.mockResolvedValue(new Api.Channel({
      id: returnBigInt(1), title: 'Channel', photo: new Api.ChatPhotoEmpty(),
      date: 0, adminRights: new Api.ChatAdminRights({ inviteUsers: true }),
    }));
    physical.getMe.mockResolvedValue(new Api.User({ id: returnBigInt(101), self: true }));
    let page = 0;
    physical.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.GetAdminsWithInvites)
        return Promise.reject(Object.assign(new Error('CHAT_ADMIN_REQUIRED'), { errorMessage: 'CHAT_ADMIN_REQUIRED' }));
      if (request instanceof Api.messages.GetExportedChatInvites) {
        if (request.revoked) return Promise.resolve({ invites: [], users: [], count: 0 });
        const index = ++page;
        return new Promise((resolve) => setTimeout(() => resolve({
          invites: [{ link: `https://t.me/+page-${index}`, adminId: '101', date: 1700000000 - index, usage: index }], users: [], count: 10,
        }), 11_000));
      }
      return Promise.resolve({ users: [], participants: [], count: 0 });
    });
    jest.mocked(TelegramClient).mockImplementation(() => physical as never);
    const read = new TelegramMtprotoClient().getAllChannelInviteLinks({
      ...config('partial-overall-timeout'), channelRef: '@example', sharedInviteRead: true,
    });
    await jest.advanceTimersByTimeAsync(60_000);
    const result = await read;
    expect(result.scope).toBe('PARTIAL_ADMINS');
    expect(result.warnings).toContain('INVITE_READ_TIMEOUT');
    expect(result.links.length).toBeGreaterThan(0);
    await jest.advanceTimersByTimeAsync(11_000);
    expect(result.links.length).toBeLessThan(10);
    jest.useRealTimers();
  });
  it('keeps global fallback links when another fallback branch reaches the overall deadline', async () => {
    jest.useFakeTimers();
    const physical = fakeClient();
    const self = new Api.User({ id: returnBigInt(101), self: true });
    physical.getEntity.mockResolvedValue(new Api.Channel({
      id: returnBigInt(1), title: 'Channel', photo: new Api.ChatPhotoEmpty(),
      date: 0, creator: true,
    }));
    physical.getMe.mockResolvedValue(self);
    let page = 0;
    physical.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.GetAdminsWithInvites)
        return Promise.resolve({ admins: [{ adminId: '101', invitesCount: 1, revokedInvitesCount: 10 }], users: [self] });
      if (request instanceof Api.messages.GetExportedChatInvites) {
        if (!(request.adminId instanceof Api.InputUserEmpty))
          return Promise.reject(Object.assign(new Error('CHAT_ADMIN_REQUIRED'), { errorMessage: 'CHAT_ADMIN_REQUIRED' }));
        if (!request.revoked)
          return Promise.resolve({ invites: [{ link: 'https://t.me/+fallback-kept', adminId: '101', date: 1700000000, usage: 2 }], users: [], count: 1 });
        const index = ++page;
        return new Promise((resolve) => setTimeout(() => resolve({
          invites: [{ link: `https://t.me/+fallback-page-${index}`, adminId: '101', date: 1700000000 - index, usage: 1, revoked: true }], users: [], count: 10,
        }), 15_000));
      }
      return Promise.resolve({ users: [self], participants: [], count: 0 });
    });
    jest.mocked(TelegramClient).mockImplementation(() => physical as never);
    const read = new TelegramMtprotoClient().getAllChannelInviteLinks({
      ...config('partial-global-fallback'), channelRef: '@example', sharedInviteRead: true,
    });
    await jest.advanceTimersByTimeAsync(60_000);
    const result = await read;
    expect(result.links.map((link) => link.url)).toContain('https://t.me/+fallback-kept');
    expect(result.warnings).toContain('INVITE_READ_TIMEOUT');
    jest.useRealTimers();
  });
  it('times out a stalled read without interrupting a publication on the same session', async () => {
    jest.useFakeTimers();
    const physical = fakeClient();
    const stalled = deferred<unknown>();
    physical.getMessages.mockReturnValueOnce(stalled.promise as never);
    physical.invoke.mockResolvedValue({ id: 42 });
    jest.mocked(TelegramClient).mockImplementation(() => physical as never);
    const credentials = config('safe-invite-read');
    const publication = await createTelegramMtprotoSession(credentials);
    const read = withSharedTelegramReadDeadline({
      key: credentials.session,
      timeoutMs: 100,
      label: 'invite read',
      create: () => createTelegramMtprotoSession(credentials),
      close: closeTelegramMtprotoSession,
      run: (client) => client.getMessages('channel', { limit: 1 }),
    });
    const result = expect(read).rejects.toThrow('timed out');
    await jest.advanceTimersByTimeAsync(100);
    await result;
    expect(physical.destroy).not.toHaveBeenCalled();
    await expect(publication.invoke({} as never)).resolves.toEqual({ id: 42 });
    stalled.resolve([]);
    await jest.runAllTimersAsync();
    await closeTelegramMtprotoSession(publication);
    jest.useRealTimers();
  });

  it('refuses another read and stops late work after the deadline', async () => {
    jest.useFakeTimers();
    const physical = fakeClient();
    const stalled = deferred<unknown>();
    physical.getMessages.mockReturnValueOnce(stalled.promise as never);
    jest.mocked(TelegramClient).mockImplementation(() => physical as never);
    const credentials = config('safe-invite-late');
    const input = {
      key: credentials.session,
      timeoutMs: 100,
      label: 'invite read',
      create: () => createTelegramMtprotoSession(credentials),
      close: closeTelegramMtprotoSession,
      run: async (client: TelegramClient) => {
        await client.getMessages('channel', { limit: 1 });
        return client.getMessages('channel', { limit: 1 });
      },
    };
    const read = withSharedTelegramReadDeadline(input);
    const result = expect(read).rejects.toThrow('timed out');
    await jest.advanceTimersByTimeAsync(100);
    await result;
    await expect(withSharedTelegramReadDeadline(input)).rejects.toThrow(
      'temporarily unavailable',
    );
    stalled.resolve([]);
    await jest.runAllTimersAsync();
    expect(physical.getMessages).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  it('stops further invite requests after Telegram reports a flood wait', async () => {
    const physical = fakeClient();
    physical.invoke.mockRejectedValueOnce(new Error('FLOOD_WAIT_30'));
    jest.mocked(TelegramClient).mockImplementation(() => physical as never);
    const credentials = config('safe-invite-flood');
    const run = withSharedTelegramReadDeadline({
      key: credentials.session,
      timeoutMs: 1000,
      label: 'invite read',
      create: () => createTelegramMtprotoSession(credentials),
      close: closeTelegramMtprotoSession,
      run: async (client) => {
        try {
          await client.invoke({} as never);
        } catch {
          /* caller attempts another page */
        }
        return client.invoke({} as never);
      },
    });
    await expect(run).rejects.toThrow('FLOOD_WAIT_30');
    expect(physical.invoke).toHaveBeenCalledTimes(1);
  });
  it('does not release a newer read when an expired read finishes late', async () => {
    jest.useFakeTimers();
    const first = deferred<void>();
    const second = deferred<void>();
    const close = jest.fn().mockResolvedValue(undefined);
    const input = {
      key: 'late-read-owner',
      timeoutMs: 100,
      label: 'read',
      create: async () => ({}),
      close,
      run: () => first.promise,
    };
    const old = withSharedTelegramReadDeadline(input);
    const rejected = expect(old).rejects.toThrow('timed out');
    await jest.advanceTimersByTimeAsync(100);
    await rejected;
    await jest.advanceTimersByTimeAsync(5_000);
    const current = withSharedTelegramReadDeadline({
      ...input,
      run: () => second.promise,
    });
    await Promise.resolve();
    first.resolve();
    await Promise.resolve();
    await expect(withSharedTelegramReadDeadline(input)).rejects.toThrow(
      'already in progress',
    );
    second.resolve();
    await current;
    expect(close).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });
  it('serves a short queue read through the CRM connection without disconnecting its update handler', async () => {
    const physical = fakeClient();
    jest.mocked(TelegramClient).mockImplementation(() => physical as never);
    const crm = await createTelegramMtprotoSession(config('crm-short-read'));
    const handler = jest.fn();
    crm.addEventHandler(handler);
    const request = await createTelegramMtprotoSession(
      config('crm-short-read'),
    );
    await expect(request.getMessages('channel', { limit: 1 })).resolves.toEqual(
      [{ id: 1 }],
    );
    await closeTelegramMtprotoSession(request);
    await closeTelegramMtprotoSession(request);
    expect(physical.connect).toHaveBeenCalledTimes(1);
    expect(physical.destroy).not.toHaveBeenCalled();
    expect(physical.handlers).toEqual([handler]);
    await closeTelegramMtprotoSession(crm);
    expect(physical.destroy).toHaveBeenCalledTimes(1);
  });

  it('waits for the pooled session before creating an isolated client with no request retries', async () => {
    const pooled = fakeClient();
    const isolated = fakeClient();
    const construct = jest.mocked(TelegramClient);
    construct
      .mockImplementationOnce(() => pooled as never)
      .mockImplementationOnce(() => isolated as never);
    const credentials = config('conversion-single-request');
    const crm = await createTelegramMtprotoSession(credentials);
    const cancellation = createTelegramMtprotoSession(
      credentials,
      undefined,
      true,
    );
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(isolated.connect).not.toHaveBeenCalled();
    } finally {
      await closeTelegramMtprotoSession(crm);
    }
    const client = await cancellation;
    try {
      expect(client).not.toBe(crm);
      expect(construct).toHaveBeenLastCalledWith(
        expect.anything(),
        123,
        'hash',
        expect.objectContaining({ requestRetries: 1 }),
      );
      expect(pooled.destroy).toHaveBeenCalledTimes(1);
    } finally {
      await closeTelegramMtprotoSession(client);
    }
  });

  it('notifies CRM once on borrower abort, permits detach, and waits for destruction before reconnecting', async () => {
    const physical = fakeClient();
    const nextPhysical = fakeClient();
    const closing = deferred<void>();
    physical.destroy.mockReturnValue(closing.promise);
    jest
      .mocked(TelegramClient)
      .mockImplementationOnce(() => physical as never)
      .mockImplementationOnce(() => nextPhysical as never);
    const crm = await new TelegramCrmMtprotoAdapter().open(
      config('crm-borrower-abort'),
    );
    const crmErrors: Error[] = [];
    let crmClosing: Promise<void> | undefined;
    const detach = crm.onUpdate(jest.fn(), (error) => {
      crmErrors.push(error);
      detach();
      crmClosing = crm.close();
    });
    expect(physical.onError).toBeUndefined();
    const controller = new AbortController();
    const request = await createTelegramMtprotoSession(
      config('crm-borrower-abort'),
      controller.signal,
    );
    controller.abort();
    for (let index = 0; index < 5; index++) await Promise.resolve();
    expect(crmErrors).toHaveLength(1);
    expect(physical.handlers).toEqual([]);
    expect(() => request.getMessages('channel', {})).toThrow('closed');
    let reconnected = false;
    const reconnecting = createTelegramMtprotoSession(
      config('crm-borrower-abort'),
    ).then((client) => {
      reconnected = true;
      return client;
    });
    for (let index = 0; index < 5; index++) await Promise.resolve();
    expect(reconnected).toBe(false);
    expect(nextPhysical.connect).not.toHaveBeenCalled();
    closing.resolve();
    const replacement = await reconnecting;
    await crmClosing;
    await closeTelegramMtprotoSession(request);
    expect(nextPhysical.connect).toHaveBeenCalledTimes(1);
    await closeTelegramMtprotoSession(replacement);
  });

  it('closes the physical transport when an earlier deadline abort listener closes its borrower first', async () => {
    const physical = fakeClient();
    jest.mocked(TelegramClient).mockImplementation(() => physical as never);
    const crm = await createTelegramMtprotoSession(
      config('publication-abort-order'),
    );
    const controller = new AbortController();
    const started = deferred<void>();
    const running = deferred<void>();
    const publication = withTelegramPublicationDeadline({
      timeoutMs: 60_000,
      signal: controller.signal,
      create: (signal) =>
        createTelegramMtprotoSession(config('publication-abort-order'), signal),
      close: closeTelegramMtprotoSession,
      run: () => {
        started.resolve();
        return running.promise;
      },
    });
    const rejected = expect(publication).rejects.toThrow(
      'publication cancelled',
    );
    await started.promise;
    controller.abort();
    await rejected;
    expect(physical.destroy).toHaveBeenCalledTimes(1);
    expect(() => crm.getMessages('channel', {})).toThrow('closed');
    await closeTelegramMtprotoSession(crm);
    running.resolve();
  });

  it('cleans up a failed connection before retrying the same persisted session', async () => {
    const failed = fakeClient();
    failed.connect.mockRejectedValue(new Error('connection refused'));
    const next = fakeClient();
    jest
      .mocked(TelegramClient)
      .mockImplementationOnce(() => failed as never)
      .mockImplementationOnce(() => next as never);
    await expect(
      createTelegramMtprotoSession(config('failed-connect')),
    ).rejects.toThrow('connection refused');
    expect(failed.destroy).toHaveBeenCalledTimes(1);
    const retry = await createTelegramMtprotoSession(config('failed-connect'));
    expect(next.connect).toHaveBeenCalledTimes(1);
    await closeTelegramMtprotoSession(retry);
  });

  it('retains ownership across a cancelled connect that resolves late', async () => {
    const late = fakeClient();
    const connected = deferred<boolean>();
    late.connect.mockReturnValue(connected.promise);
    const next = fakeClient();
    jest
      .mocked(TelegramClient)
      .mockImplementationOnce(() => late as never)
      .mockImplementationOnce(() => next as never);
    const controller = new AbortController();
    const opening = createTelegramMtprotoSession(
      config('late-connect'),
      controller.signal,
    );
    for (let index = 0; index < 5; index++) await Promise.resolve();
    const cancelled = expect(opening).rejects.toThrow('cancel connect');
    controller.abort(new Error('cancel connect'));
    await cancelled;
    const replacement = createTelegramMtprotoSession(config('late-connect'));
    for (let index = 0; index < 5; index++) await Promise.resolve();
    expect(next.connect).not.toHaveBeenCalled();
    connected.resolve(true);
    const client = await replacement;
    // Abort interrupts the in-flight attempt; its late continuation closes
    // again before the physical session lease may pass to the replacement.
    expect(late.destroy).toHaveBeenCalledTimes(2);
    expect(next.connect).toHaveBeenCalledTimes(1);
    await closeTelegramMtprotoSession(client);
  });

  it('hands off the idle CRM session after confirmed close and resumes CRM after the isolated operation', async () => {
    const pooled = fakeClient();
    const isolated = fakeClient();
    const resumed = fakeClient();
    const unrelated = fakeClient();
    const closing = deferred<void>();
    pooled.destroy.mockReturnValue(closing.promise);
    const construct = jest.mocked(TelegramClient);
    construct
      .mockImplementationOnce(() => pooled as never)
      .mockImplementationOnce(() => unrelated as never)
      .mockImplementationOnce(() => isolated as never)
      .mockImplementationOnce(() => resumed as never);

    const credentials = config('operator-handoff');
    const adapter = new TelegramCrmMtprotoAdapter();
    const crm = await adapter.open(credentials);
    const other = await createTelegramMtprotoSession(
      config('unrelated-handoff'),
    );
    const reconnect = deferred<Awaited<ReturnType<typeof adapter.open>>>();
    const suspended = jest.fn(async (error: Error) => {
      detach();
      await crm.close();
      await (error as Error & { finished?: Promise<void> }).finished;
      reconnect.resolve(await adapter.open(credentials));
    });
    const detach = crm.onUpdate(jest.fn(), suspended, () => true);

    const channelId = returnBigInt(42);
    const peer = new Api.InputPeerChannel({
      channelId,
      accessHash: returnBigInt(1),
    });
    const telegram = new TelegramMtprotoClient();
    jest
      .spyOn(telegram, 'resolveStoredChannel')
      .mockResolvedValue({ peer, channel: { isCreator: true } } as never);
    isolated.getMe.mockResolvedValue(
      new Api.User({ id: returnBigInt(41), self: true }),
    );
    const deleteStarted = deferred<void>();
    const acknowledgement = deferred<Api.UpdateShort>();
    isolated.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.DeleteScheduledMessages) {
        expect(request.id).toEqual([812]);
        deleteStarted.resolve();
        return acknowledgement.promise;
      }
      return Promise.resolve({ messages: [] });
    });
    const ack = new Api.UpdateShort({
      date: 1,
      update: new Api.UpdateDeleteScheduledMessages({
        peer: new Api.PeerChannel({ channelId }),
        messages: [812],
      }),
    });
    const recordDeletionAck = jest.fn().mockResolvedValue(undefined);
    const pending = telegram.deleteScheduledPost({
      ...credentials,
      channel: { telegramChatId: '42' },
      messageIds: ['812'],
      scheduleAt: new Date(Date.now() + 60_000),
      verifyBeforeDelete: jest.fn(),
      operatorWithdrawal: {
        telegramUserId: '41',
        markDispatching: jest.fn().mockResolvedValue(undefined),
        recordNotDispatched: jest.fn(),
        recordDeletionAck,
      },
    });
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(suspended).toHaveBeenCalledTimes(1);
      expect(pooled.destroy).toHaveBeenCalledTimes(1);
      expect(isolated.connect).not.toHaveBeenCalled();
      await expect(other.getMessages('channel', { limit: 1 })).resolves.toEqual(
        [{ id: 1 }],
      );
      expect(unrelated.destroy).not.toHaveBeenCalled();

      closing.resolve();
      await Promise.race([deleteStarted.promise, pending]);
      expect(construct).toHaveBeenLastCalledWith(
        expect.anything(),
        123,
        'hash',
        expect.objectContaining({ requestRetries: 1 }),
      );
      expect(resumed.connect).not.toHaveBeenCalled();
      acknowledgement.resolve(ack);
      await pending;
      const deletes = isolated.invoke.mock.calls.filter(
        ([request]) => request instanceof Api.messages.DeleteScheduledMessages,
      );
      expect(deletes).toHaveLength(1);
      expect(recordDeletionAck).toHaveBeenCalledTimes(1);
      const nextCrm = await reconnect.promise;
      expect(resumed.connect).toHaveBeenCalledTimes(1);
      await nextCrm.close();
    } finally {
      closing.resolve();
      acknowledgement.resolve(ack);
      await pending.catch(() => undefined);
      detach();
      await crm.close();
      await closeTelegramMtprotoSession(other);
    }
  });

  it('does not start an isolated operator client after unconfirmed CRM transport shutdown', async () => {
    const pooled = fakeClient();
    pooled.destroy.mockRejectedValue(new Error('synthetic close failure'));
    const construct = jest
      .mocked(TelegramClient)
      .mockImplementation(() => pooled as never);
    const credentials = config('operator-unconfirmed-shutdown');
    const crm = await new TelegramCrmMtprotoAdapter().open(credentials);
    const detach = crm.onUpdate(jest.fn(), jest.fn(), () => true);
    try {
      await expect(
        createTelegramMtprotoSession(
          credentials,
          AbortSignal.timeout(100),
          true,
          'operator-withdrawal',
        ),
      ).rejects.toThrow('shutdown could not be confirmed');
      expect(pooled.connect).toHaveBeenCalledTimes(1);
    } finally {
      detach();
      await crm.close().catch(() => undefined);
    }
  });

  it('leaves a CRM request and any additional shared borrower alone', async () => {
    const pooled = fakeClient();
    const pendingRpc = deferred<unknown>();
    const state = { pts: 1, qts: 0, date: 1, seq: 1 };
    jest.mocked(TelegramClient).mockImplementation(() => pooled as never);
    const credentials = config('operator-busy-crm');
    const crm = await new TelegramCrmMtprotoAdapter().open(credentials);
    const invalidated = jest.fn();
    const canYield = jest.fn().mockReturnValue(false);
    const detach = crm.onUpdate(jest.fn(), invalidated, canYield);
    const read = await createTelegramMtprotoSession(credentials);
    const tryHandoff = () =>
      createTelegramMtprotoSession(
        credentials,
        AbortSignal.timeout(100),
        true,
        'operator-withdrawal',
      );
    try {
      await expect(tryHandoff()).rejects.toThrow('in use');
      await closeTelegramMtprotoSession(read);
      await expect(tryHandoff()).rejects.toThrow('in use');
      canYield.mockReturnValue(true);
      pooled.invoke.mockReturnValueOnce(pendingRpc.promise);
      const active = crm.getState();
      await expect(tryHandoff()).rejects.toThrow('in use');
      pendingRpc.resolve(state);
      await active;
      expect(invalidated).not.toHaveBeenCalled();
      expect(pooled.destroy).not.toHaveBeenCalled();
    } finally {
      pendingRpc.resolve(state);
      detach();
      await closeTelegramMtprotoSession(read);
      await crm.close();
    }
  });

  it('does not release or replace a physical session after unconfirmed shutdown', async () => {
    const physical = fakeClient();
    physical.destroy.mockRejectedValue(new Error('destroy failed'));
    physical.disconnect.mockRejectedValue(new Error('disconnect failed'));
    jest.mocked(TelegramClient).mockImplementation(() => physical as never);
    const client = await createTelegramMtprotoSession(config('failed-close'));
    await expect(closeTelegramMtprotoSession(client)).rejects.toThrow(
      'shutdown could not be confirmed',
    );
    await expect(
      createTelegramMtprotoSession(config('failed-close')),
    ).rejects.toThrow('shutdown could not be confirmed');
    expect(physical.connect).toHaveBeenCalledTimes(1);
    expect(physical.destroy).toHaveBeenCalledTimes(1);
  });
});
