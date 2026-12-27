import { Api } from 'telegram';
import { TelegramInvitePreviewAdapter } from './telegram-invite-preview.adapter';
import {
  closeTelegramMtprotoSession,
  createTelegramMtprotoSession,
} from './telegram-mtproto-session.factory';

jest.mock('./telegram-mtproto-session.factory', () => ({
  createTelegramMtprotoSession: jest.fn(),
  closeTelegramMtprotoSession: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('./telegram-crm-profile-photos', () => ({
  telegramAvatarDataUrl: jest
    .fn()
    .mockResolvedValue('data:image/webp;base64,abc'),
}));

it('closes the client when an invite check stalls past the deadline', async () => {
  jest.useFakeTimers();
  const client = {
    invoke: jest.fn().mockReturnValue(new Promise(() => undefined)),
  };
  jest.mocked(createTelegramMtprotoSession).mockResolvedValue(client as never);
  jest.mocked(closeTelegramMtprotoSession).mockClear();
  try {
    const result = new TelegramInvitePreviewAdapter().read(
      { apiId: '1', apiHash: 'test', session: 'test' },
      'SyntheticHash1',
    );
    await jest.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toBeNull();
    expect(closeTelegramMtprotoSession).toHaveBeenCalledWith(client);
  } finally {
    jest.useRealTimers();
  }
});

it('keeps the reservation if shutdown cannot be confirmed', async () => {
  jest.useFakeTimers();
  const client = {
    invoke: jest.fn().mockReturnValue(new Promise(() => undefined)),
  };
  const release = jest.fn().mockResolvedValue(undefined);
  jest.mocked(createTelegramMtprotoSession).mockResolvedValue(client as never);
  jest
    .mocked(closeTelegramMtprotoSession)
    .mockRejectedValueOnce(new Error('shutdown unconfirmed'));
  try {
    const result = new TelegramInvitePreviewAdapter().read(
      { apiId: '1', apiHash: 'test', session: 'test' },
      'SyntheticHash1',
      release,
    );
    await jest.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toBeNull();
    expect(release).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

it('closes the client when downloading the invitation photo stalls', async () => {
  jest.useFakeTimers();
  const photo = new Api.Photo({
    id: 3 as never,
    accessHash: 2 as never,
    fileReference: Buffer.alloc(0),
    date: 1,
    sizes: [new Api.PhotoSize({ type: 'm', w: 2, h: 2, size: 4 })],
    dcId: 1,
  });
  const client = {
    invoke: jest.fn().mockResolvedValue(
      new Api.ChatInvite({
        broadcast: true,
        color: 0,
        title: 'News',
        photo,
        participantsCount: 123,
      }),
    ),
    downloadMedia: jest.fn().mockReturnValue(new Promise(() => undefined)),
  };
  const release = jest.fn().mockResolvedValue(undefined);
  jest.mocked(createTelegramMtprotoSession).mockResolvedValue(client as never);
  jest.mocked(closeTelegramMtprotoSession).mockClear();
  try {
    const result = new TelegramInvitePreviewAdapter().read(
      { apiId: '1', apiHash: 'test', session: 'test' },
      'SyntheticHash1',
      release,
    );
    await jest.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toBeNull();
    expect(closeTelegramMtprotoSession).toHaveBeenCalledWith(client);
    expect(release).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

it('does not start a photo download when an invite response arrives after timeout', async () => {
  jest.useFakeTimers();
  let finish!: (value: Api.ChatInvite) => void;
  const pending = new Promise<Api.ChatInvite>((resolve) => {
    finish = resolve;
  });
  const client = {
    invoke: jest.fn().mockReturnValue(pending),
    downloadMedia: jest.fn(),
  };
  jest.mocked(createTelegramMtprotoSession).mockResolvedValue(client as never);
  try {
    const result = new TelegramInvitePreviewAdapter().read(
      { apiId: '1', apiHash: 'test', session: 'test' },
      'SyntheticHash1',
    );
    await jest.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toBeNull();
    const photo = new Api.Photo({
      id: 3 as never,
      accessHash: 2 as never,
      fileReference: Buffer.alloc(0),
      date: 1,
      sizes: [],
      dcId: 1,
    });
    finish(
      new Api.ChatInvite({
        broadcast: true,
        color: 0,
        title: 'News',
        photo,
        participantsCount: 123,
      }),
    );
    await jest.advanceTimersByTimeAsync(0);
    expect(client.downloadMedia).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

it('reads the invitation and its photo without joining the channel', async () => {
  const photo = new Api.Photo({
    id: 3 as never,
    accessHash: 2 as never,
    fileReference: Buffer.alloc(0),
    date: 1,
    sizes: [new Api.PhotoSize({ type: 'm', w: 2, h: 2, size: 4 })],
    dcId: 1,
  });
  const client = {
    invoke: jest.fn().mockResolvedValue(
      new Api.ChatInvite({
        broadcast: true,
        color: 0,
        title: 'News',
        photo,
        participantsCount: 123,
      }),
    ),
    downloadMedia: jest.fn().mockResolvedValue(Buffer.from('picture')),
  };
  jest.mocked(createTelegramMtprotoSession).mockResolvedValue(client as never);
  await expect(
    new TelegramInvitePreviewAdapter().read(
      { apiId: '1', apiHash: 'test', session: 'test' },
      'SyntheticHash1',
    ),
  ).resolves.toEqual({
    title: 'News',
    photoUrl: 'data:image/webp;base64,abc',
    subscribers: 123,
  });
  expect(client.invoke).toHaveBeenCalledTimes(1);
  expect(client.invoke.mock.calls[0][0]).toBeInstanceOf(
    Api.messages.CheckChatInvite,
  );
});

it('reads a channel the account has already joined without joining again', async () => {
  const channel = new Api.Channel({
    id: 3 as never,
    title: 'Joined',
    broadcast: true,
    photo: new Api.ChatPhotoEmpty(),
    date: 1,
    participantsCount: 45,
  });
  const client = {
    invoke: jest
      .fn()
      .mockResolvedValue(new Api.ChatInviteAlready({ chat: channel })),
    downloadProfilePhoto: jest.fn().mockResolvedValue(undefined),
  };
  jest.mocked(createTelegramMtprotoSession).mockResolvedValue(client as never);
  await expect(
    new TelegramInvitePreviewAdapter().read(
      { apiId: '1', apiHash: 'test', session: 'test' },
      'SyntheticHash1',
    ),
  ).resolves.toEqual({ title: 'Joined', photoUrl: null, subscribers: 45 });
  expect(client.invoke).toHaveBeenCalledTimes(1);
});

it('limits invite checks per minute', async () => {
  const client = {
    invoke: jest.fn().mockResolvedValue(
      new Api.ChatInvite({
        broadcast: true,
        color: 0,
        title: 'News',
        photo: new Api.PhotoEmpty({ id: 1 as never }),
        participantsCount: 123,
      }),
    ),
  };
  jest.mocked(createTelegramMtprotoSession).mockResolvedValue(client as never);
  const adapter = new TelegramInvitePreviewAdapter();
  for (let i = 0; i < 21; i++)
    await adapter.read(
      { apiId: '1', apiHash: 'test', session: 'test' },
      `SyntheticHash${i}`,
    );
  expect(client.invoke).toHaveBeenCalledTimes(20);
});
