import { Api } from 'telegram';

export class ScheduledCancellationRejected extends Error {
  constructor() {
    super(
      'Telegram rejected scheduled deletion because the sender was not an admin.',
    );
  }
}

export function assertScheduledCancellationAck(
  result: Api.TypeUpdates,
  peer: Api.TypeInputPeer,
  messageIds: string[],
  rejectPublicationMapping = false,
) {
  const updates = cancellationUpdates(result);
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
    rejectPublicationMapping &&
    matching.some(
      (update) =>
        update.sentMessages?.length &&
        update.messages.some((id) => ids.includes(id)),
    );
  if (!reportsPublication && ids.every((id) => deleted.has(id))) return;
  throw new Error('Telegram did not acknowledge every scheduled ID.');
}

function cancellationUpdates(result: Api.TypeUpdates) {
  return result instanceof Api.UpdateShort
    ? [result.update]
    : 'updates' in result
      ? result.updates
      : [];
}

export function assertOperatorScheduledWithdrawalAck(
  result: Api.TypeUpdates,
  peer: Api.TypeInputPeer,
  messageIds: string[],
) {
  const updates = cancellationUpdates(result);
  const cancellations = updates.filter(
    (update) => update instanceof Api.UpdateDeleteScheduledMessages,
  );
  const ids = new Set(messageIds.map(Number));
  const [ack] = cancellations;
  if (
    !(peer instanceof Api.InputPeerChannel) ||
    !ids.size ||
    ids.size !== messageIds.length ||
    cancellations.length !== 1 ||
    !(ack.peer instanceof Api.PeerChannel) ||
    !peer.channelId.equals(ack.peer.channelId) ||
    // Teleproto decodes an absent optional TL field as null.
    (ack.sentMessages !== undefined && ack.sentMessages !== null) ||
    ack.messages.length !== ids.size ||
    new Set(ack.messages).size !== ids.size ||
    ack.messages.some((id) => !ids.has(id)) ||
    updates.some(
      (update) =>
        update instanceof Api.UpdateNewChannelMessage &&
        update.message instanceof Api.Message &&
        update.message.fromScheduled &&
        update.message.peerId instanceof Api.PeerChannel &&
        peer.channelId.equals(update.message.peerId.channelId),
    )
  )
    throw new Error(
      'Telegram did not acknowledge the exact withdrawal without publication.',
    );
}
