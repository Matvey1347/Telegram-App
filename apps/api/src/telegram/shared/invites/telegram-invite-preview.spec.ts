import sharp from 'sharp';
import { Api } from 'telegram';
import { returnBigInt } from 'telegram/Helpers';
import { TelegramInvitePreviewService } from './telegram-invite-preview';

const credentials = { apiId: '1', apiHash: 'hash', session: 'session' };
const secret = 'PrivateInviteHash';
const channel = (over: object = {}) =>
  new Api.Channel({
    id: returnBigInt(77),
    title: 'Ours',
    photo: new Api.ChatPhotoEmpty(),
    date: 0,
    ...over,
  });

function setup(answer: () => unknown) {
  const requests: unknown[] = [];
  const client = {
    invoke: jest.fn((request: unknown) => {
      requests.push(request);
      return Promise.resolve().then(answer);
    }),
    downloadMedia: jest.fn(),
    downloadProfilePhoto: jest.fn(),
  };
  const mtproto = {
    createClient: jest.fn().mockResolvedValue(client),
    closeClient: jest.fn().mockResolvedValue(undefined),
    withTimeout: <T>(operation: Promise<T>) => operation,
  };
  const service = new TelegramInvitePreviewService(mtproto as never);
  return { service, client, mtproto, requests };
}

describe('channel preview by a link', () => {
  it('reads the name and avatar of a private channel without joining it', async () => {
    const photo = new Api.Photo({
      id: returnBigInt(1),
      accessHash: returnBigInt(1),
      fileReference: Buffer.from('ref'),
      date: 0,
      dcId: 1,
      sizes: [new Api.PhotoSize({ type: 'm', w: 320, h: 320, size: 10 })],
    });
    const { service, client, mtproto, requests } = setup(
      () =>
        new Api.ChatInvite({
          title: 'Private',
          photo,
          participantsCount: 5,
          color: 0,
        }),
    );
    client.downloadMedia.mockResolvedValue(
      await sharp({
        create: { width: 8, height: 8, channels: 3, background: 'red' },
      })
        .png()
        .toBuffer(),
    );
    const found = await service.read(credentials, { inviteHash: secret });
    expect(found).toMatchObject({
      title: 'Private',
      telegramChatId: null,
      admin: false,
    });
    expect((found as { photoUrl: string }).photoUrl).toMatch(
      /^data:image\/webp;base64,/,
    );
    expect(requests).toHaveLength(1);
    expect(requests[0]).toBeInstanceOf(Api.messages.CheckChatInvite);
    expect(mtproto.closeClient).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the creator', { creator: true }, true],
    [
      'an admin who may invite',
      { adminRights: new Api.ChatAdminRights({ inviteUsers: true }) },
      true,
    ],
    [
      'an admin who may not invite',
      { adminRights: new Api.ChatAdminRights({ postMessages: true }) },
      false,
    ],
    ['a subscriber', {}, false],
  ])('knows the chat and the rights of %s', async (_who, over, admin) => {
    const { service } = setup(
      () => new Api.ChatInviteAlready({ chat: channel(over) }),
    );
    await expect(
      service.read(credentials, { inviteHash: secret }),
    ).resolves.toEqual({
      title: 'Ours',
      photoUrl: null,
      telegramChatId: '77',
      admin,
    });
  });

  it('keeps the channel when its photo cannot be read', async () => {
    const { service, client } = setup(
      () =>
        new Api.ChatInviteAlready({
          chat: channel({
            photo: new Api.ChatPhoto({ photoId: returnBigInt(1), dcId: 1 }),
          }),
        }),
    );
    client.downloadProfilePhoto.mockRejectedValue(new Error('timeout'));
    await expect(
      service.read(credentials, { inviteHash: secret }),
    ).resolves.toMatchObject({ title: 'Ours', photoUrl: null });
  });

  it.each([
    [{ errorMessage: 'INVITE_HASH_EXPIRED' }, { problem: 'EXPIRED' }],
    [{ errorMessage: 'INVITE_HASH_INVALID' }, { problem: 'NOT_FOUND' }],
    [
      { errorMessage: 'FLOOD', seconds: 30 },
      { problem: 'LIMITED', waitSeconds: 30 },
    ],
    [new Error(`socket closed for ${secret}`), { problem: 'UNAVAILABLE' }],
  ])('names the problem without the invite: %#', async (error, problem) => {
    const { service } = setup(() => {
      throw error as Error;
    });
    await expect(
      service.read(credentials, { inviteHash: secret }),
    ).resolves.toEqual(problem);
  });

  it('does not take a person or a bot for a channel', async () => {
    const { service } = setup(() => ({ chats: [], users: [{}] }));
    await expect(
      service.read(credentials, { username: 'some_bot' }),
    ).resolves.toEqual({ problem: 'NOT_FOUND' });
  });
});
