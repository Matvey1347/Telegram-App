import { ServiceUnavailableException } from '@nestjs/common';
import { Api, type TelegramClient } from 'telegram';
import {
  telegramTransportDisabled,
  type DeploymentEnvironment,
} from '../../../config/deployment-config';
import { localReadonlyMtproto } from '../../../config/local-readonly-mtproto';
import {
  assertTelegramTransportEnabled,
  TELEGRAM_TRANSPORT_DISABLED_CODE,
} from '../core/telegram-transport-guard';

/** Why a local stand opens an MTProto session. Anything else stays refused while the transport is closed. */
export type TelegramMtprotoLocalStandUse = 'login' | 'crm-read';

/** Signing in. Nothing else passes until Telegram itself has named the account. */
const LOGIN_REQUESTS = new Set([
  'auth.ExportLoginToken',
  'auth.ImportLoginToken',
  'auth.SendCode',
  'auth.ResendCode',
  'auth.SignIn',
  'auth.CheckPassword',
  'account.GetPassword',
]);
/** Reading dialogs, messages, profiles and files. No request here sends, publishes, schedules, edits or deletes. */
const READ_REQUESTS = new Set([
  'users.GetUsers',
  'users.GetFullUser',
  'contacts.ResolveUsername',
  'messages.GetDialogs',
  'messages.GetPeerDialogs',
  'messages.GetDialogFilters',
  'messages.GetHistory',
  'messages.GetMessages',
  'messages.GetChats',
  'messages.GetCustomEmojiDocuments',
  'channels.GetChannels',
  'channels.GetMessages',
  'account.GetNotifySettings',
  'updates.GetState',
  'updates.GetDifference',
  'photos.GetUserPhotos',
  'upload.GetFile',
  'help.GetConfig',
  // A file kept in another data centre is read through the same account's exported authorization.
  'auth.ExportAuthorization',
  'auth.ImportAuthorization',
]);

const refused = () =>
  new ServiceUnavailableException(TELEGRAM_TRANSPORT_DISABLED_CODE);

/**
 * Null while the transport is open: the session is opened as always. With the transport closed it throws,
 * unless this is a local stand with read-only accounts and the session is opened to sign in or to read CRM.
 */
export function telegramMtprotoLocalStandAccess(
  use?: TelegramMtprotoLocalStandUse,
  environment?: DeploymentEnvironment,
) {
  if (!telegramTransportDisabled(environment)) return null;
  const accounts = localReadonlyMtproto(environment);
  if (!accounts || !use) assertTelegramTransportEnabled(environment);
  return { use: use!, allows: accounts!.allows };
}

function authorizedUserId(result: unknown) {
  const authorization =
    result instanceof Api.auth.LoginTokenSuccess
      ? result.authorization
      : result;
  return authorization instanceof Api.auth.Authorization
    ? String(authorization.user.id)
    : null;
}

/**
 * Makes an open client read-only for the stand. Every request of the client goes through `invoke` or
 * `invokeWithSender`, so the limit holds for whatever code later borrows this client from the pool.
 * A stored session must first prove whose it is; a login proves it by the authorization Telegram returns.
 */
export async function restrictTelegramMtprotoToLocalStand(
  client: TelegramClient,
  access: NonNullable<ReturnType<typeof telegramMtprotoLocalStandAccess>>,
) {
  const send = client.invoke.bind(client) as (
    request: unknown,
    dcId?: number,
  ) => Promise<unknown>;
  const sendWith = client.invokeWithSender?.bind(client) as
    | ((request: unknown, sender: unknown) => Promise<unknown>)
    | undefined;
  let identified = false;
  const guarded = async (request: unknown, run: () => Promise<unknown>) => {
    const name = String((request as { className?: unknown })?.className);
    if (!LOGIN_REQUESTS.has(name) && !(identified && READ_REQUESTS.has(name)))
      throw refused();
    const result = await run();
    const userId = authorizedUserId(result);
    if (userId && !access.allows(userId)) {
      // The wrong account has just signed in: its new session is ended and never saved.
      await send(new Api.auth.LogOut()).catch(() => undefined);
      throw refused();
    }
    if (userId) identified = true;
    return result;
  };
  Object.assign(client, {
    invoke: (request: unknown, dcId?: number) =>
      guarded(request, () => send(request, dcId)),
    invokeWithSender: (request: unknown, sender: unknown) =>
      guarded(request, () =>
        sendWith ? sendWith(request, sender) : Promise.reject(refused()),
      ),
  });
  if (access.use !== 'crm-read') return;
  const [self] = (await send(
    new Api.users.GetUsers({ id: [new Api.InputUserSelf()] }),
  )) as Array<{ id?: unknown }>;
  if (!access.allows(String(self?.id))) throw refused();
  identified = true;
}
