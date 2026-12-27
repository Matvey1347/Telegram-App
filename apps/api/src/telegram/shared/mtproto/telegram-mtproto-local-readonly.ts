import { ServiceUnavailableException } from '@nestjs/common';
import { Api, type TelegramClient } from 'telegram';
import { MTProtoSender } from 'telegram/network';
import {
  telegramTransportDisabled,
  type DeploymentEnvironment,
} from '../../../config/deployment-config';
import {
  localCrmManualSendEnabled,
  localReadonlyMtproto,
} from '../../../config/local-readonly-mtproto';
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

/** Connection upkeep teleproto sends by itself; none of them acts for the account. */
const SERVICE_REQUESTS = new Set([
  'Ping',
  'PingDelayDisconnect',
  'GetFutureSalts',
  'RpcDropAnswer',
  'DestroySession',
  'auth.BindTempAuthKey',
  'help.GetConfig',
]);
const WRAPPERS = new Set([
  'InvokeWithLayer',
  'InitConnection',
  'InvokeWithoutUpdates',
]);

type Gate = {
  use: TelegramMtprotoLocalStandUse;
  identified: boolean;
  checkingSelf?: boolean;
  ending?: boolean;
  manualRequest?: Api.messages.SendMessage;
};
/** Clients of a stand. A sender of any other client may send nothing once the queue below is limited. */
const gates = new WeakMap<object, Gate>();
// Pool leases proxy property reads to the physical client; sender queues use the WeakMap.
const localStandGate = Symbol('local-stand-gate');

function unwrapped(request: unknown) {
  let current = request as
    | { className?: unknown; classType?: unknown; query?: unknown }
    | undefined;
  while (current && WRAPPERS.has(String(current.className)))
    current = current.query as typeof current;
  return current;
}

function permits(gate: Gate | undefined, request: unknown) {
  const current = unwrapped(request);
  // Acknowledgements and other protocol messages are not requests and do nothing by themselves.
  if (current?.classType === 'constructor') return true;
  const name = String(current?.className);
  if (!gate) return false;
  return (
    SERVICE_REQUESTS.has(name) ||
    (gate.use === 'login' && LOGIN_REQUESTS.has(name)) ||
    (gate.identified && READ_REQUESTS.has(name)) ||
    (gate.identified &&
      Boolean(gate.manualRequest) &&
      gate.manualRequest === current) ||
    Boolean(gate.checkingSelf && name === 'users.GetUsers') ||
    Boolean(gate.ending && name === 'auth.LogOut')
  );
}

type QueuedState = { request: unknown; reject: (error: Error) => void };
type SenderQueue = {
  _client?: object;
  _enqueue: (state: QueuedState, atStart?: boolean) => void;
};
let queueLimited = false;

/**
 * Every request leaves through a sender's queue: `invoke`, `send`, the media scheduler that uploads file parts,
 * and any sender handed out by the client. A stand limits that queue once, for the whole process; a server
 * never calls this and keeps teleproto untouched.
 */
function limitSenderQueue() {
  if (queueLimited) return;
  const sender = MTProtoSender.prototype as unknown as SenderQueue;
  const enqueue = sender._enqueue;
  // A teleproto that queues another way must not be used unguarded.
  if (typeof enqueue !== 'function') throw refused();
  sender._enqueue = function (this: SenderQueue, state, atStart) {
    const gate = this._client ? gates.get(this._client) : undefined;
    if (!permits(gate, state.request)) return state.reject(refused());
    if (
      gate &&
      gate.manualRequest &&
      gate.manualRequest === unwrapped(state.request)
    )
      gate.manualRequest = undefined;
    enqueue.call(this, state, atStart);
  };
  queueLimited = true;
}

/** Admit one explicit CRM text through the sender gate; no other write gains access. */
export async function withLocalCrmManualSend<T>(
  client: TelegramClient,
  request: Api.messages.SendMessage,
  send: () => Promise<T>,
  environment?: DeploymentEnvironment,
): Promise<T> {
  if (!telegramTransportDisabled(environment)) return send();
  const gate = (client as TelegramClient & { [localStandGate]?: Gate })[
    localStandGate
  ];
  if (
    !localCrmManualSendEnabled(environment) ||
    !gate?.identified ||
    gate.use !== 'crm-read' ||
    gate.manualRequest ||
    !(request instanceof Api.messages.SendMessage) ||
    !(request.peer instanceof Api.InputPeerUser) ||
    request.scheduleDate != null
  )
    throw refused();
  gate.manualRequest = request;
  try {
    return await send();
  } finally {
    if (gate.manualRequest === request) gate.manualRequest = undefined;
  }
}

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
 * Makes a client read-only for the stand; call it before the client connects. The limit is on the senders'
 * queue, so it holds for whatever code later borrows this client from the pool. The returned step runs after
 * the connection: a stored session must first prove whose it is, a login proves it by the authorization
 * Telegram returns.
 */
export function restrictTelegramMtprotoToLocalStand(
  client: TelegramClient,
  access: NonNullable<ReturnType<typeof telegramMtprotoLocalStandAccess>>,
) {
  limitSenderQueue();
  const gate: Gate = { use: access.use, identified: false };
  gates.set(client, gate);
  Object.defineProperty(client, localStandGate, { value: gate });
  const send = client.invoke.bind(client) as (
    request: unknown,
    dcId?: number,
  ) => Promise<unknown>;
  const sendWith = client.invokeWithSender?.bind(client) as
    | ((request: unknown, sender: unknown) => Promise<unknown>)
    | undefined;
  const guarded = async (request: unknown, run: () => Promise<unknown>) => {
    if (!permits(gate, request)) throw refused();
    const result = await run();
    const userId = authorizedUserId(result);
    if (userId && !access.allows(userId)) {
      // The wrong account has just signed in: its new session is ended and never saved.
      gate.identified = false;
      gate.ending = true;
      await send(new Api.auth.LogOut()).catch(() => undefined);
      gate.ending = false;
      throw refused();
    }
    if (userId) gate.identified = true;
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
  return async () => {
    if (access.use !== 'crm-read') return;
    gate.checkingSelf = true;
    const [self] = (await send(
      new Api.users.GetUsers({ id: [new Api.InputUserSelf()] }),
    ).finally(() => (gate.checkingSelf = false))) as Array<{ id?: unknown }>;
    if (!access.allows(String(self?.id))) throw refused();
    gate.identified = true;
  };
}
