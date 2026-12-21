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
    rejectPublicationMapping &&
    matching.some(
      (update) =>
        update.sentMessages?.length &&
        update.messages.some((id) => ids.includes(id)),
    );
  if (!reportsPublication && ids.every((id) => deleted.has(id))) return;
  throw new Error('Telegram did not acknowledge every scheduled ID.');
}
