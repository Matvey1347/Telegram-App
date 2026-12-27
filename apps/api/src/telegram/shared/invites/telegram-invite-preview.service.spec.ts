import { Api } from 'telegram';
import sharp from 'sharp';
import { TelegramInvitePreviewService } from './telegram-invite-preview.service';
import { createTelegramMtprotoSession } from '../mtproto/telegram-mtproto-session.factory';

jest.mock('../mtproto/telegram-mtproto-session.factory', () => ({
  createTelegramMtprotoSession: jest.fn(),
  closeTelegramMtprotoSession: jest.fn().mockResolvedValue(undefined),
}));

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
    new TelegramInvitePreviewService(credentials).read('+SyntheticHash1'),
  ).resolves.toEqual({ title: 'Books', photoUrl: null, subscribers: 42 });
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke.mock.calls[0][0]).toBeInstanceOf(Api.messages.CheckChatInvite);
});

it('returns no preview when the account or Telegram is unavailable', async () => {
  const missing = new TelegramInvitePreviewService(() => Promise.resolve(null));
  await expect(missing.read('+SyntheticHash1')).resolves.toBeNull();
  const invoke = jest.fn().mockRejectedValue(new Error('offline'));
  jest
    .mocked(createTelegramMtprotoSession)
    .mockResolvedValue({ invoke } as never);
  const service = new TelegramInvitePreviewService(() =>
    Promise.resolve({
      apiId: '1',
      apiHash: 'hash',
      session: 'unavailable-preview',
    }),
  );
  await expect(service.read('+SyntheticHash1')).resolves.toBeNull();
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
  const service = new TelegramInvitePreviewService(() =>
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
    photoUrl: expect.stringMatching(/^data:image\/webp;base64,/),
  });
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke.mock.calls[0][0]).toBeInstanceOf(Api.messages.CheckChatInvite);
});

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
    const service = new TelegramInvitePreviewService(() =>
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
    expect(invoke.mock.calls[0][0]).toBeInstanceOf(
      Api.messages.CheckChatInvite,
    );
  },
);
