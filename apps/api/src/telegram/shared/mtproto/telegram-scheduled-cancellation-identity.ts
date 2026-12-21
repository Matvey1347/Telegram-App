import { createHash } from 'node:crypto';
import { Api } from 'telegram';

/** Stable identity for the Telegram message types supported by conversion recovery. */
export function scheduledCancellationIdentity(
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
  return createHash('sha256')
    .update(
      JSON.stringify([
        message.id,
        message.date,
        message.editDate ?? null,
        message.message,
        message.groupedId?.toString() ?? null,
        message.replyTo?.getBytes().toString('hex') ?? null,
        message.fwdFrom?.getBytes().toString('hex') ?? null,
        message.entities?.map((entity) => entity.getBytes().toString('hex')) ??
          [],
        message.replyMarkup?.getBytes().toString('hex') ?? null,
        photo,
      ]),
    )
    .digest('hex');
}
