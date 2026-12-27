import { Api } from 'telegram';
import { returnBigInt } from 'telegram/Helpers';
import {
  restrictTelegramMtprotoToLocalStand,
  telegramMtprotoLocalStandAccess,
} from './telegram-mtproto-local-readonly';

const OWNER = '7700000001';
const stand = {
  TELEGRAM_TRANSPORT_DISABLED: 'true',
  NODE_ENV: 'development',
  DATABASE_ENV: 'local',
  DATABASE_URL: 'postgresql://localhost:5432/stand',
  TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: OWNER,
};
const CLOSED = 'TELEGRAM_TRANSPORT_DISABLED';
const request = (type: { className: string }) => ({
  className: type.className,
});
const authorization = (id: string) =>
  new Api.auth.Authorization({
    user: new Api.UserEmpty({ id: returnBigInt(id) }),
  });

function client(self = OWNER) {
  const sent: string[] = [];
  const answer = jest.fn(async (sentRequest: { className: string }) => {
    sent.push(sentRequest.className);
    if (sentRequest.className === 'users.GetUsers')
      return [{ id: returnBigInt(self) }];
    return { ok: true } as unknown;
  });
  return { sent, answer, invoke: answer, invokeWithSender: answer };
}
const open = async (use: 'login' | 'crm-read', self = OWNER) => {
  const telegram = client(self);
  await restrictTelegramMtprotoToLocalStand(
    telegram as never,
    telegramMtprotoLocalStandAccess(use, stand)!,
  )();
  return telegram;
};

describe('MTProto on a local stand', () => {
  it('changes nothing while the transport is open, whatever else is set', () => {
    for (const environment of [
      {},
      { ...stand, TELEGRAM_TRANSPORT_DISABLED: 'false' },
      {
        ...stand,
        TELEGRAM_TRANSPORT_DISABLED: undefined,
        NODE_ENV: 'production',
        RAILWAY_ENVIRONMENT: 'production',
      },
    ]) {
      expect(
        telegramMtprotoLocalStandAccess(undefined, environment),
      ).toBeNull();
      expect(
        telegramMtprotoLocalStandAccess('crm-read', environment),
      ).toBeNull();
    }
  });

  it.each([
    [
      'a session opened for anything but login or CRM reading',
      stand,
      undefined,
    ],
    [
      'an empty account list',
      { ...stand, TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: '' },
      'crm-read',
    ],
    [
      'a server with a closed transport',
      { ...stand, NODE_ENV: 'production' },
      'crm-read',
    ],
    ['a hosting platform', { ...stand, RAILWAY_SERVICE_ID: 'api' }, 'login'],
  ] as const)('refuses %s', (_name, environment, use) => {
    expect(() => telegramMtprotoLocalStandAccess(use, environment)).toThrow(
      CLOSED,
    );
  });

  it('reads dialogs, messages, profiles and files of a listed account', async () => {
    const telegram = await open('crm-read');
    for (const type of [
      Api.messages.GetDialogs,
      Api.messages.GetPeerDialogs,
      Api.messages.GetHistory,
      Api.messages.GetMessages,
      Api.messages.GetDialogFilters,
      Api.users.GetFullUser,
      Api.contacts.ResolveUsername,
      Api.updates.GetDifference,
      Api.photos.GetUserPhotos,
    ])
      await expect(telegram.invoke(request(type))).resolves.toEqual({
        ok: true,
      });
    await expect(
      telegram.invokeWithSender(request(Api.upload.GetFile)),
    ).resolves.toEqual({ ok: true });
  });

  it.each(
    [
      Api.messages.SendMessage,
      Api.messages.SendMedia,
      Api.messages.SendMultiMedia,
      Api.messages.ForwardMessages,
      Api.messages.SendReaction,
      Api.messages.SetTyping,
      Api.messages.ReadHistory,
      Api.messages.EditMessage,
      Api.messages.DeleteMessages,
      Api.messages.DeleteHistory,
      Api.messages.UpdatePinnedMessage,
      Api.messages.UpdateDialogFilter,
      Api.messages.SendScheduledMessages,
      Api.messages.DeleteScheduledMessages,
      Api.messages.GetScheduledHistory,
      Api.messages.ExportChatInvite,
      Api.messages.ImportChatInvite,
      Api.channels.DeleteMessages,
      Api.channels.ReadHistory,
      Api.channels.JoinChannel,
      Api.channels.EditTitle,
      Api.channels.EditPhoto,
      Api.account.UpdateNotifySettings,
      Api.account.UpdateProfile,
      Api.account.UpdateStatus,
      Api.upload.SaveFilePart,
      Api.auth.LogOut,
    ].map((type) => [type.className, type] as const),
  )('refuses %s before it reaches Telegram', async (_name, type) => {
    const telegram = await open('crm-read');
    telegram.sent.length = 0;
    await expect(telegram.invoke(request(type))).rejects.toThrow(CLOSED);
    await expect(telegram.invokeWithSender(request(type))).rejects.toThrow(
      CLOSED,
    );
    expect(telegram.sent).toEqual([]);
  });

  it('refuses a request it cannot name', async () => {
    const telegram = await open('crm-read');
    await expect(telegram.invoke({} as never)).rejects.toThrow(CLOSED);
    await expect(telegram.invoke(undefined as never)).rejects.toThrow(CLOSED);
  });

  it('refuses a stored session of an account that is not listed, without touching it', async () => {
    const telegram = client('7700000009');
    await expect(
      restrictTelegramMtprotoToLocalStand(
        telegram as never,
        telegramMtprotoLocalStandAccess('crm-read', stand)!,
      )(),
    ).rejects.toThrow(CLOSED);
    expect(telegram.sent).toEqual(['users.GetUsers']);
    await expect(
      telegram.invoke(request(Api.messages.GetDialogs)),
    ).rejects.toThrow(CLOSED);
  });

  it('lets a login only sign in until Telegram names a listed account', async () => {
    const telegram = await open('login');
    expect(telegram.sent).toEqual([]);
    await expect(
      telegram.invoke(request(Api.users.GetFullUser)),
    ).rejects.toThrow(CLOSED);
    await expect(
      telegram.invoke(request(Api.messages.SendMessage)),
    ).rejects.toThrow(CLOSED);
    await expect(telegram.invoke(request(Api.auth.SendCode))).resolves.toEqual({
      ok: true,
    });
    telegram.answer.mockResolvedValueOnce(authorization(OWNER));
    await telegram.invoke(request(Api.auth.SignIn));
    await expect(
      telegram.invoke(request(Api.users.GetFullUser)),
    ).resolves.toEqual({ ok: true });
    await expect(
      telegram.invoke(request(Api.messages.SendMessage)),
    ).rejects.toThrow(CLOSED);
  });

  it('ends the session of an unlisted account that signed in by QR or by code', async () => {
    for (const result of [
      authorization('7700000009'),
      new Api.auth.LoginTokenSuccess({
        authorization: authorization('7700000009'),
      }),
    ]) {
      const telegram = await open('login');
      telegram.answer.mockResolvedValueOnce(result);
      await expect(
        telegram.invoke(request(Api.auth.ExportLoginToken)),
      ).rejects.toThrow(CLOSED);
      expect(telegram.sent).toEqual(['auth.LogOut']);
      await expect(
        telegram.invoke(request(Api.users.GetFullUser)),
      ).rejects.toThrow(CLOSED);
    }
  });
});
