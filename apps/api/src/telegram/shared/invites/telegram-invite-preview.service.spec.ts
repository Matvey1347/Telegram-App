import { Api } from 'telegram';
import { Logger } from '@nestjs/common';
import sharp from 'sharp';
import { FloodWaitError, InviteHashExpiredError } from 'telegram/errors';
import { TelegramInvitePreviewService } from './telegram-invite-preview.service';
import {
  createTelegramMtprotoSession,
  closeTelegramMtprotoSession,
} from '../mtproto/telegram-mtproto-session.factory';

jest.mock('../mtproto/telegram-mtproto-session.factory', () => ({
  createTelegramMtprotoSession: jest.fn(),
  closeTelegramMtprotoSession: jest.fn().mockResolvedValue(undefined),
}));

const makeService = (
  credentials: () => Promise<{
    apiId: string;
    apiHash: string;
    session: string;
  } | null>,
) =>
  new TelegramInvitePreviewService(
    credentials,
    {
      acquire: () =>
        Promise.resolve({
          signal: new AbortController().signal,
          release: () => Promise.resolve(),
        }),
    } as never,
    'account',
  );

it('previews a private invite without joining', async () => {
  const invoke = jest.fn().mockResolvedValue(
    new Api.ChatInvite({
      title: 'Books',
      photo: new Api.PhotoEmpty({ id: 1 as never }),
      participantsCount: 42,
      color: 0,
    }),
  );
  jest
    .mocked(createTelegramMtprotoSession)
    .mockResolvedValue({ invoke } as never);
  const credentials = () =>
    Promise.resolve({ apiId: '1', apiHash: 'hash', session: 'dedicated' });
  await expect(
    makeService(credentials).read('+SyntheticHash1'),
  ).resolves.toEqual({ title: 'Books', photoUrl: null, subscribers: 42 });
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith(expect.any(Api.messages.CheckChatInvite));
});

it('resolves a private invite title even when its channel ID is unavailable', async () => {
  jest.mocked(createTelegramMtprotoSession).mockResolvedValue({
    invoke: jest.fn().mockResolvedValue(
      new Api.ChatInvite({
        title: 'Репортёр Київ',
        photo: new Api.PhotoEmpty({ id: 1 as never }),
        participantsCount: 42,
        color: 0,
      }),
    ),
  } as never);
  const service = makeService(() =>
    Promise.resolve({ apiId: '1', apiHash: 'hash', session: 'identity' }),
  );
  await expect(service.inspect('+SyntheticHash1')).resolves.toEqual({
    state: 'unknown',
    title: 'Репортёр Київ',
  });
});

it('returns a channel identity only when Telegram exposes it', async () => {
  const channel = new Api.Channel({
    id: 123 as never,
    title: 'Books',
    photo: new Api.ChatPhotoEmpty(),
    date: 1,
  });
  jest.mocked(createTelegramMtprotoSession).mockResolvedValue({
    invoke: jest
      .fn()
      .mockResolvedValue(new Api.ChatInviteAlready({ chat: channel })),
  } as never);
  const service = makeService(() =>
    Promise.resolve({ apiId: '1', apiHash: 'hash', session: 'identity' }),
  );
  await expect(service.identify('+SyntheticHash1')).resolves.toEqual({
    state: 'known',
    channelId: '123',
  });
  await expect(service.identify('+AnotherHash12')).resolves.toMatchObject({
    state: 'wait',
  });
});

it('resolves a public channel name for verification', async () => {
  const channel = new Api.Channel({
    id: 123 as never,
    title: 'Books',
    photo: new Api.ChatPhotoEmpty(),
    date: 1,
  });
  const getEntity = jest.fn().mockResolvedValue(channel);
  jest
    .mocked(createTelegramMtprotoSession)
    .mockResolvedValue({ getEntity } as never);
  const service = makeService(() =>
    Promise.resolve({
      apiId: '1',
      apiHash: 'hash',
      session: 'public-identity',
    }),
  );
  await expect(service.identify('books_channel')).resolves.toEqual({
    state: 'known',
    channelId: '123',
  });
  expect(getEntity).toHaveBeenCalledWith('books_channel');
});

it('rejects a supergroup or expired invitation instead of saving it as unchecked', async () => {
  const channel = new Api.Channel({
    id: 123 as never,
    title: 'Group',
    photo: new Api.ChatPhotoEmpty(),
    date: 1,
    megagroup: true,
  });
  jest
    .mocked(createTelegramMtprotoSession)
    .mockResolvedValueOnce({
      getEntity: jest.fn().mockResolvedValue(channel),
    } as never)
    .mockResolvedValueOnce({
      invoke: jest
        .fn()
        .mockRejectedValue(new InviteHashExpiredError({ request: undefined })),
    } as never);
  const first = makeService(() =>
    Promise.resolve({ apiId: '1', apiHash: 'hash', session: 'invalid-group' }),
  );
  const second = makeService(() =>
    Promise.resolve({ apiId: '1', apiHash: 'hash', session: 'expired-invite' }),
  );
  await expect(first.identify('group_name')).resolves.toEqual({
    state: 'invalid',
  });
  await expect(second.identify('+SyntheticHash1')).resolves.toEqual({
    state: 'invalid',
  });
});

it('treats a nonexistent public username as invalid', async () => {
  jest.mocked(createTelegramMtprotoSession).mockResolvedValue({
    getEntity: jest
      .fn()
      .mockRejectedValue(new Error('No user has "missing_region" as username')),
  } as never);
  const service = makeService(() =>
    Promise.resolve({ apiId: '1', apiHash: 'hash', session: 'missing-public' }),
  );
  await expect(service.identify('missing_region')).resolves.toEqual({
    state: 'invalid',
  });
});

it('reports a Telegram flood wait without retrying', async () => {
  const invoke = jest
    .fn()
    .mockRejectedValue(new FloodWaitError({ request: undefined, capture: 37 }));
  jest
    .mocked(createTelegramMtprotoSession)
    .mockResolvedValue({ invoke } as never);
  const service = makeService(() =>
    Promise.resolve({ apiId: '1', apiHash: 'hash', session: 'flood' }),
  );
  await expect(service.identify('+SyntheticHash1')).resolves.toEqual({
    state: 'flood',
    retryAfterSeconds: 37,
  });
  expect(invoke).toHaveBeenCalledTimes(1);
  await expect(service.identify('+AnotherHash12')).resolves.toMatchObject({
    state: 'flood',
  });
  expect(invoke).toHaveBeenCalledTimes(1);
});

it('honours a flood wait raised by another preview on the same account', async () => {
  const invoke = jest
    .fn()
    .mockRejectedValue(new FloodWaitError({ request: undefined, capture: 37 }));
  jest
    .mocked(createTelegramMtprotoSession)
    .mockResolvedValue({ invoke } as never);
  const service = makeService(() =>
    Promise.resolve({
      apiId: '1',
      apiHash: 'hash',
      session: 'shared-flood-case',
    }),
  );
  await expect(service.read('+SyntheticHash1')).resolves.toBeNull();
  await expect(service.identify('+AnotherHash12')).resolves.toMatchObject({
    state: 'flood',
  });
  expect(invoke).toHaveBeenCalledTimes(1);
});

it('waits rather than treating an in-flight preview as an unverified invite', async () => {
  let release!: (value: Api.ChatInvite) => void;
  const pending = new Promise<Api.ChatInvite>((resolve) => {
    release = resolve;
  });
  jest
    .mocked(createTelegramMtprotoSession)
    .mockResolvedValue({ invoke: jest.fn().mockReturnValue(pending) } as never);
  const service = makeService(() =>
    Promise.resolve({ apiId: '1', apiHash: 'hash', session: 'inflight-case' }),
  );
  const first = service.read('+SyntheticHash1');
  await new Promise((resolve) => setTimeout(resolve, 0));
  await expect(service.identify('+AnotherHash12')).resolves.toMatchObject({
    state: 'wait',
  });
  release(
    new Api.ChatInvite({
      title: 'Books',
      photo: new Api.PhotoEmpty({ id: 1 as never }),
      participantsCount: 1,
      color: 0,
    }),
  );
  await first;
});

it('returns no preview when the account or Telegram is unavailable', async () => {
  const missing = makeService(() => Promise.resolve(null));
  await expect(missing.read('+SyntheticHash1')).resolves.toBeNull();
  const invoke = jest.fn().mockRejectedValue(new Error('offline'));
  jest
    .mocked(createTelegramMtprotoSession)
    .mockResolvedValue({ invoke } as never);
  const service = makeService(() =>
    Promise.resolve({
      apiId: '1',
      apiHash: 'hash',
      session: 'unavailable-preview',
    }),
  );
  await expect(service.read('+SyntheticHash1')).resolves.toBeNull();
});

it('reports a safe Telegram error code while refusing the preview', async () => {
  const warn = jest
    .spyOn(Logger.prototype, 'warn')
    .mockImplementation(() => undefined);
  try {
    const error = Object.assign(new Error('sensitive invite and credentials'), {
      errorMessage: 'AUTH_KEY_UNREGISTERED',
    });
    jest.mocked(createTelegramMtprotoSession).mockResolvedValue({
      invoke: jest.fn().mockRejectedValue(error),
    } as never);
    const service = makeService(() =>
      Promise.resolve({
        apiId: '1',
        apiHash: 'secret',
        session: 'diagnostic-test',
      }),
    );
    await expect(service.read('+SyntheticHash1')).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('AUTH_KEY_UNREGISTERED'),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(
      /sensitive|secret|SyntheticHash1/,
    );
  } finally {
    warn.mockRestore();
  }
});

it('signals an expired invite when the caller requests a reason', async () => {
  const error = Object.assign(new Error('sensitive invite'), {
    errorMessage: 'INVITE_HASH_EXPIRED',
  });
  jest
    .mocked(createTelegramMtprotoSession)
    .mockResolvedValue({ invoke: jest.fn().mockRejectedValue(error) } as never);
  const service = makeService(() =>
    Promise.resolve({ apiId: '1', apiHash: 'hash', session: 'expired-test' }),
  );
  await expect(
    service.read('+SyntheticHash1', 'test', true),
  ).rejects.toMatchObject({ name: 'TelegramInviteExpiredError' });
});

it('does not open a transport while another process owns the preview account', async () => {
  jest.mocked(createTelegramMtprotoSession).mockClear();
  const credentials = () =>
    Promise.resolve({ apiId: '1', apiHash: 'hash', session: 'dedicated-busy' });
  const lease = { acquire: jest.fn().mockResolvedValue(null) };
  const Service = TelegramInvitePreviewService as unknown as new (
    resolver: typeof credentials,
    coordinator: typeof lease,
  ) => TelegramInvitePreviewService;
  await expect(
    new Service(credentials, lease).read('+SyntheticHash1'),
  ).resolves.toBeNull();
  expect(createTelegramMtprotoSession).not.toHaveBeenCalled();
});

it('holds the lease until a timed-out transport confirms shutdown', async () => {
  jest.useFakeTimers();
  let closed!: () => void;
  const shutdown = new Promise<void>((resolve) => {
    closed = resolve;
  });
  const release = jest.fn().mockResolvedValue(undefined);
  jest.mocked(closeTelegramMtprotoSession).mockReturnValueOnce(shutdown);
  const invoke = jest.fn().mockResolvedValue(
    new Api.ChatInvite({
      title: 'Books',
      photo: new Api.PhotoEmpty({ id: 1 as never }),
      participantsCount: 42,
      color: 0,
    }),
  );
  jest
    .mocked(createTelegramMtprotoSession)
    .mockResolvedValue({ invoke } as never);
  const service = new TelegramInvitePreviewService(
    () =>
      Promise.resolve({ apiId: '1', apiHash: 'hash', session: 'slow-close' }),
    {
      acquire: () =>
        Promise.resolve({ signal: new AbortController().signal, release }),
    } as never,
    'account',
  );
  try {
    const pending = service.read('+SyntheticHash1');
    await jest.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toBeNull();
    expect(release).not.toHaveBeenCalled();
    closed();
    await jest.advanceTimersByTimeAsync(0);
    expect(release).toHaveBeenCalledTimes(1);
  } finally {
    closed();
    jest.useRealTimers();
  }
});

it('closes the transport if the process loses its lease', async () => {
  const controller = new AbortController();
  const release = jest.fn().mockResolvedValue(undefined);
  let respond!: (value: Api.ChatInvite) => void;
  const response = new Promise<Api.ChatInvite>((resolve) => {
    respond = resolve;
  });
  const invoke = jest.fn().mockReturnValue(response);
  const client = { invoke };
  jest.mocked(closeTelegramMtprotoSession).mockClear();
  jest.mocked(createTelegramMtprotoSession).mockResolvedValue(client as never);
  const service = new TelegramInvitePreviewService(
    () =>
      Promise.resolve({ apiId: '1', apiHash: 'hash', session: 'lease-loss' }),
    {
      acquire: () => Promise.resolve({ signal: controller.signal, release }),
    } as never,
    'account',
  );
  const pending = service.read('+SyntheticHash1');
  for (let i = 0; i < 10 && !invoke.mock.calls.length; i++)
    await Promise.resolve();
  expect(invoke).toHaveBeenCalledTimes(1);
  controller.abort();
  for (let i = 0; i < 10 && !release.mock.calls.length; i++)
    await Promise.resolve();
  expect(closeTelegramMtprotoSession).toHaveBeenCalledWith(client);
  expect(release).toHaveBeenCalledTimes(1);
  respond(
    new Api.ChatInvite({
      title: 'Books',
      photo: new Api.PhotoEmpty({ id: 1 as never }),
      participantsCount: 42,
      color: 0,
    }),
  );
  await pending;
});

it('returns the picture along with the channel name and subscriber count', async () => {
  const picture = await sharp({
    create: { width: 8, height: 8, channels: 3, background: 'red' },
  })
    .png()
    .toBuffer();
  const photo = new Api.Photo({
    id: 1 as never,
    accessHash: 2 as never,
    fileReference: Buffer.from('x'),
    date: 1,
    dcId: 1,
    sizes: [
      new Api.PhotoStrippedSize({ type: 'i', bytes: Buffer.from([1, 2, 3]) }),
      new Api.PhotoSize({ type: 's', w: 8, h: 8, size: picture.length }),
    ],
  });
  const invoke = jest.fn().mockResolvedValue(
    new Api.ChatInvite({
      title: 'Books',
      photo,
      participantsCount: 42,
      color: 0,
    }),
  );
  const downloadMedia = jest.fn().mockResolvedValue(picture);
  jest
    .mocked(createTelegramMtprotoSession)
    .mockResolvedValue({ invoke, downloadMedia } as never);
  const service = makeService(() =>
    Promise.resolve({
      apiId: '1',
      apiHash: 'hash',
      session: 'dedicated-photo',
    }),
  );
  const result = await service.read('+SyntheticHash1');
  expect(result).toMatchObject({
    title: 'Books',
    subscribers: 42,
  });
  expect(result?.photoUrl).toMatch(/^data:image\/webp;base64,/);
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith(expect.any(Api.messages.CheckChatInvite));
});

it.each(['cached', 'progressive', 'stripped'])(
  'returns a channel picture supplied as a %s thumbnail',
  async (kind) => {
    const picture = await sharp({
      create: { width: 8, height: 8, channels: 3, background: 'blue' },
    })
      .png()
      .toBuffer();
    const size =
      kind === 'cached'
        ? new Api.PhotoCachedSize({ type: 's', w: 8, h: 8, bytes: picture })
        : kind === 'progressive'
          ? new Api.PhotoSizeProgressive({
              type: 's',
              w: 8,
              h: 8,
              sizes: [picture.length],
            })
          : new Api.PhotoStrippedSize({
              type: 'i',
              bytes: Buffer.from([1, 2, 3]),
            });
    const photo = new Api.Photo({
      id: 1 as never,
      accessHash: 2 as never,
      fileReference: Buffer.from('x'),
      date: 1,
      dcId: 1,
      sizes: [size],
    });
    const invoke = jest.fn().mockResolvedValue(
      new Api.ChatInvite({
        title: 'Books',
        photo,
        participantsCount: 42,
        color: 0,
      }),
    );
    const downloadMedia = jest.fn().mockResolvedValue(picture);
    jest
      .mocked(createTelegramMtprotoSession)
      .mockResolvedValue({ invoke, downloadMedia } as never);
    const service = makeService(() =>
      Promise.resolve({ apiId: '1', apiHash: 'hash', session: `size-${kind}` }),
    );
    const result = await service.read('+SyntheticHash1');
    expect(result?.photoUrl).toMatch(/^data:image\/webp;base64,/);
  },
);

it.each(['already', 'peek'])(
  'reads a channel exposed by Telegram as %s',
  async (kind) => {
    const channel = new Api.Channel({
      id: 1 as never,
      title: 'Books',
      photo: new Api.ChatPhotoEmpty(),
      date: 1,
      participantsCount: 42,
    });
    const response =
      kind === 'already'
        ? new Api.ChatInviteAlready({ chat: channel })
        : new Api.ChatInvitePeek({ chat: channel, expires: 10 });
    const invoke = jest.fn().mockResolvedValue(response);
    jest
      .mocked(createTelegramMtprotoSession)
      .mockResolvedValue({ invoke } as never);
    const service = makeService(() =>
      Promise.resolve({
        apiId: '1',
        apiHash: 'hash',
        session: `dedicated-${kind}`,
      }),
    );
    await expect(service.read('+SyntheticHash1')).resolves.toEqual({
      title: 'Books',
      photoUrl: null,
      subscribers: 42,
    });
    expect(invoke).toHaveBeenCalledWith(
      expect.any(Api.messages.CheckChatInvite),
    );
  },
);
