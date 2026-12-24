import { createHash } from 'node:crypto';
import { Api } from 'telegram';

/** Stable identity for the Telegram message types supported by conversion recovery. */
export function scheduledCancellationSnapshot(
  message: unknown,
  peer: Api.TypeInputPeer,
) {
  if (
    !(message instanceof Api.Message) ||
    !(message.peerId instanceof Api.PeerChannel) ||
    !(peer instanceof Api.InputPeerChannel) ||
    !message.peerId.channelId.equals(peer.channelId)
  )
    return undefined;
  const media = message.media;
  let photo: [string, boolean, number | null] | null = null;
  if (media && !(media instanceof Api.MessageMediaEmpty)) {
    if (
      !(media instanceof Api.MessageMediaPhoto) ||
      !(media.photo instanceof Api.Photo) ||
      media.livePhoto ||
      media.video
    )
      return undefined;
    photo = [
      media.photo.id.toString(),
      Boolean(media.spoiler),
      media.ttlSeconds ?? null,
    ];
  }
  const entities =
    message.entities?.map((entity) => entity.getBytes().toString('hex')) ?? [];
  const payload = JSON.stringify([
    message.id,
    message.date,
    message.editDate ?? null,
    message.message,
    message.groupedId?.toString() ?? null,
    message.replyTo?.getBytes().toString('hex') ?? null,
    message.fwdFrom?.getBytes().toString('hex') ?? null,
    entities,
    message.replyMarkup?.getBytes().toString('hex') ?? null,
    photo,
  ]);
  return {
    payload,
    identity: createHash('sha256').update(payload).digest('hex'),
    contentIdentity: createHash('sha256')
      .update(JSON.stringify([message.message, entities, photo]))
      .digest('hex'),
  };
}
