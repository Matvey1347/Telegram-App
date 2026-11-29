import type { ResolvedEmoji } from '@telegram-system/shared';
import sharp from 'sharp';
import { Api, type TelegramClient } from 'telegram';
import { getInputPeer, getPeerId } from 'telegram/Utils';
import {
  crmForwardPeer,
  type CrmForwardEntities,
} from './telegram-crm-message-metadata';

const PAGE_DOWNLOAD_LIMIT = 6;
const CACHE_LIMIT = 96;
const MAX_IMAGE_BYTES = 3 * 1024;

type SourcePhoto = Api.UserProfilePhoto | Api.ChatPhoto;

export class TelegramCrmForwardAvatars {
  private readonly cache = new Map<
    string,
    Promise<ResolvedEmoji | undefined>
  >();

  constructor(private readonly client: TelegramClient) {}

  async readPage(
    rows: Api.TypeMessage[],
    entities: CrmForwardEntities,
    conversation: Api.TypeInputPeer,
  ): Promise<ReadonlyMap<string, ResolvedEmoji>> {
    const pending = new Map<string, Promise<ResolvedEmoji | undefined>>();
    let started = 0;
    for (const row of rows) {
      if (!(row instanceof Api.Message) || !row.fwdFrom?.fromId) continue;
      const source = crmForwardPeer(row, entities);
      if (!(source instanceof Api.User || source instanceof Api.Chat || source instanceof Api.Channel)) continue;
      const photo = source.photo;
      if (!(photo instanceof Api.UserProfilePhoto || photo instanceof Api.ChatPhoto)) continue;
      const id = getPeerId(source);
      if (pending.has(id) || getPeerId(row.fwdFrom.fromId) !== id) continue;
      const key = `${id}:${photo.photoId}`;
      let item = this.cache.get(key);
      if (!item) {
        if (started >= PAGE_DOWNLOAD_LIMIT) continue;
        started += 1;
        const reference = { peer: conversation, msgId: row.id };
        // Minimal peers returned with history are addressable through the
        // forwarded message rather than a non-reusable access hash.
        item = Promise.resolve().then(() => {
          const peer = source instanceof Api.User && source.min
            ? new Api.InputPeerUserFromMessage({ ...reference, userId: source.id })
            : source instanceof Api.Channel && source.min
              ? new Api.InputPeerChannelFromMessage({ ...reference, channelId: source.id })
              : getInputPeer(source);
          return this.download(peer, photo, key);
        }).catch(() => undefined);
        this.cache.set(key, item);
        void item.then((icon) => {
          if (!icon && this.cache.get(key) === item) this.cache.delete(key);
        });
        if (this.cache.size > CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value!);
      }
      pending.set(id, item);
    }
    const results = await Promise.all(
      [...pending].map(async ([id, item]) => [id, await item] as const),
    );
    return new Map(results.flatMap(([id, icon]) => icon ? [[id, icon] as const] : []));
  }

  private async download(peer: Api.TypeInputPeer, photo: SourcePhoto, id: string): Promise<ResolvedEmoji | undefined> {
    const bytes = await this.client.downloadFile(
      new Api.InputPeerPhotoFileLocation({ peer, photoId: photo.photoId, big: false }),
      { dcId: photo.dcId, signal: AbortSignal.timeout(2400), requestTimeout: 2000 },
    );
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > 256 * 1024) return undefined;
    const image = await sharp(bytes, { limitInputPixels: 1024 * 1024 })
      .resize(48, 48, { fit: 'cover' })
      .webp({ quality: 76 })
      .toBuffer();
    if (image.length > MAX_IMAGE_BYTES) return undefined;
    return { type: 'image', id, url: `data:image/webp;base64,${image.toString('base64')}` };
  }
}
