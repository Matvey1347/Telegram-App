import sharp from 'sharp';
import { Api, type TelegramClient } from 'telegram';
import { getInputPeer } from 'telegram/Utils';

const CACHE_LIMIT = 128;
const PAGE_LIMIT = 12;
const DOWNLOAD_CONCURRENCY = 4;
const PHOTO_TIMEOUT_MS = 2400;
const FAILURE_TTL_MS = 5 * 60_000;

export class TelegramCrmProfilePhotos {
  private readonly cache = new Map<string, {
    result: Promise<string | undefined>;
    retryAt?: number;
  }>();

  constructor(private readonly client: TelegramClient) {}

  async readPage(users: readonly Api.User[]) {
    const photos = new Map<Api.User, string>();
    const pending: Api.User[] = [];
    for (const user of users) {
      if (!(user.photo instanceof Api.UserProfilePhoto)) continue;
      const cached = this.cached(this.key(user, user.photo));
      if (cached) {
        const photo = await cached.result;
        if (photo) photos.set(user, photo);
      } else if (pending.length < PAGE_LIMIT) {
        pending.push(user);
      }
    }
    const signal = AbortSignal.timeout(PHOTO_TIMEOUT_MS);
    for (let offset = 0; offset < pending.length && !signal.aborted; offset += DOWNLOAD_CONCURRENCY) {
      await Promise.all(pending.slice(offset, offset + DOWNLOAD_CONCURRENCY).map(async (user) => {
        const photo = await this.read(user, undefined, signal);
        if (photo) photos.set(user, photo);
      }));
    }
    return photos;
  }

  read(user: Api.User, peer?: Api.TypeInputPeer, signal = AbortSignal.timeout(PHOTO_TIMEOUT_MS)) {
    if (!(user.photo instanceof Api.UserProfilePhoto)) return Promise.resolve(undefined);
    const photo = user.photo;
    const key = this.key(user, photo);
    const cached = this.cached(key);
    if (cached) return cached.result;

    const entry: { result: Promise<string | undefined>; retryAt?: number } = {
      result: Promise.resolve().then(() => this.download(peer ?? getInputPeer(user), photo, signal))
        .catch(() => undefined)
        .then((result) => {
          if (!result) entry.retryAt = Date.now() + FAILURE_TTL_MS;
          return result;
        }),
    };
    this.cache.set(key, entry);
    if (this.cache.size > CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value!);
    return entry.result;
  }

  private key(user: Api.User, photo: Api.UserProfilePhoto) {
    return `${user.id}:${photo.photoId}`;
  }

  private cached(key: string) {
    const entry = this.cache.get(key);
    if (entry?.retryAt && entry.retryAt <= Date.now()) {
      this.cache.delete(key);
      return undefined;
    }
    return entry;
  }

  private async download(peer: Api.TypeInputPeer, photo: Api.UserProfilePhoto, signal: AbortSignal) {
    const bytes = await this.client.downloadFile(
      new Api.InputPeerPhotoFileLocation({ peer, photoId: photo.photoId, big: false }),
      { dcId: photo.dcId, signal, requestTimeout: 2000 },
    );
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > 256 * 1024) return undefined;
    const image = await sharp(bytes, { limitInputPixels: 1024 * 1024 })
      .rotate()
      .resize(96, 96, { fit: 'cover', withoutEnlargement: true })
      .webp({ quality: 78 })
      .toBuffer();
    if (image.length > 6 * 1024) return undefined;
    return `data:image/webp;base64,${image.toString('base64')}`;
  }
}
