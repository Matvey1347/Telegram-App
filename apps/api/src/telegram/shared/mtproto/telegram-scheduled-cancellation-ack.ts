import { Api } from 'telegram';

export class ScheduledCancellationReplyUnconfirmed extends Error {
  constructor() {
    super('Telegram did not acknowledge every scheduled ID.');
  }
}

export function assertScheduledCancellationAck(
  result: Api.TypeUpdates,
  peer: Api.TypeInputPeer,
  messageIds: string[],
  classifyConversionReply = false,
) {
  const updates =
    result instanceof Api.UpdateShort
      ? [result.update]
      : 'updates' in result
        ? result.updates
        : [];
  const cancellations = updates.filter(
    (update) => update instanceof Api.UpdateDeleteScheduledMessages,
  );
  const matchesPeer = (update: Api.UpdateDeleteScheduledMessages) =>
    peer instanceof Api.InputPeerChannel &&
    update.peer instanceof Api.PeerChannel &&
    peer.channelId.equals(update.peer.channelId);
  const matching = cancellations.filter(matchesPeer);
  const ids = messageIds.map(Number);
  const deleted = new Set(
    matching.flatMap((update) =>
      update.sentMessages?.length ? [] : update.messages,
    ),
  );
  const reportsPublication =
    classifyConversionReply &&
    matching.some(
      (update) =>
        update.sentMessages?.length &&
        update.messages.some((id) => ids.includes(id)),
    );
  if (!reportsPublication && ids.every((id) => deleted.has(id))) return;
  if (
    classifyConversionReply &&
    peer instanceof Api.InputPeerChannel &&
    cancellations.every(
      (update) => matchesPeer(update) && !update.sentMessages?.length,
    )
  )
    throw new ScheduledCancellationReplyUnconfirmed();
  throw new Error('Telegram did not acknowledge every scheduled ID.');
}
