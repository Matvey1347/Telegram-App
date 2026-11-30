import { telegramVideoMimeType } from '@telegram-system/shared';
import { Api } from 'telegram';
import { getPeerId } from 'telegram/Utils';
import { CRM_FORWARD_PRESENTATION_VERSION, type CrmForwardSource, type ResolvedEmoji } from '@telegram-system/shared';

export function crmSafeFileName(value: string) {
  return (
    value
      // ASCII controls and separators cannot be HTTP/header/path file names.
      // eslint-disable-next-line no-control-regex
      .replace(/[\\/\u0000-\u001f\u007f]/g, '_')
      .replace(/^\.+/, '')
      .slice(0, 180) || 'attachment'
  );
}

export function crmMessageReactions(value?: Api.TypeMessageReactions) {
  return (value?.results ?? []).slice(0, 100).flatMap((item) => {
    const emoji =
      item.reaction instanceof Api.ReactionEmoji
        ? item.reaction.emoticon
        : item.reaction instanceof Api.ReactionCustomEmoji
          ? `custom:${item.reaction.documentId.toString()}`
          : null;
    return emoji && Number.isSafeInteger(item.count) && item.count > 0
      ? [{ emoji, count: item.count, chosen: item.chosenOrder !== undefined }]
      : [];
  });
}

export function crmMessageEntities(
  entities: Api.TypeMessageEntity[] | undefined,
  text: string,
) {
  const types: Record<string, string> = {
    MessageEntityBold: 'bold',
    MessageEntityItalic: 'italic',
    MessageEntityUnderline: 'underline',
    MessageEntityStrike: 'strike',
    MessageEntityCode: 'code',
    MessageEntityPre: 'pre',
    MessageEntityTextUrl: 'textUrl',
    MessageEntityUrl: 'url',
    MessageEntitySpoiler: 'spoiler',
    MessageEntityBlockquote: 'blockquote',
    MessageEntityCustomEmoji: 'customEmoji',
  };
  return (entities ?? []).slice(0, 100).flatMap((entity) => {
    const type = types[entity.className];
    if (
      !type ||
      entity.offset < 0 ||
      entity.length <= 0 ||
      entity.offset + entity.length > text.length
    )
      return [];
    const url =
      entity instanceof Api.MessageEntityTextUrl ? entity.url : undefined;
    if (url && !/^(https?:\/\/|mailto:)/i.test(url)) return [];
    return [
      {
        type,
        offset: entity.offset,
        length: entity.length,
        ...(url ? { url: url.slice(0, 2048) } : {}),
        ...(entity instanceof Api.MessageEntityPre
          ? { language: entity.language.slice(0, 50) }
          : {}),
        ...(entity instanceof Api.MessageEntityCustomEmoji
          ? { documentId: entity.documentId.toString() }
          : {}),
      },
    ];
  });
}

export function crmMessageMedia(value?: Api.TypeMessageMedia) {
  if (
    value instanceof Api.MessageMediaDocument &&
    value.document instanceof Api.Document
  ) {
    const doc = value.document;
    const audio = doc.attributes.find(
      (a): a is Api.DocumentAttributeAudio =>
        a instanceof Api.DocumentAttributeAudio,
    );
    const video = doc.attributes.find(
      (a): a is Api.DocumentAttributeVideo =>
        a instanceof Api.DocumentAttributeVideo,
    );
    const filename = doc.attributes.find(
      (a): a is Api.DocumentAttributeFilename =>
        a instanceof Api.DocumentAttributeFilename,
    );
    const detectedVideo = telegramVideoMimeType(doc.mimeType, filename?.fileName);
    const raster = /^image\/(?:jpeg|png|gif|webp|avif)$/i.test(doc.mimeType);
    return {
      kind: audio ? 'audio' : video || detectedVideo ? 'video' : raster ? 'image' : 'file',
      fileName: crmSafeFileName(
        filename?.fileName ?? (audio?.voice ? 'voice.ogg' : detectedVideo === 'video/mp4' ? 'video.mp4' : 'attachment'),
      ),
      mimeType: (detectedVideo ?? doc.mimeType).slice(0, 100),
      size: Number(doc.size.toString()),
      ...(audio
        ? { duration: audio.duration, voice: Boolean(audio.voice) }
        : {}),
      ...(video ? { duration: video.duration, width: video.w, height: video.h } : {}),
    };
  }
  if (
    value instanceof Api.MessageMediaPhoto &&
    value.photo instanceof Api.Photo
  ) {
    const sizes = value.photo.sizes.flatMap((s) =>
      s instanceof Api.PhotoSize
        ? [s.size]
        : s instanceof Api.PhotoSizeProgressive
          ? s.sizes
          : [],
    );
    const dimensions = value.photo.sizes
      .filter((size): size is Api.PhotoSize | Api.PhotoSizeProgressive | Api.PhotoCachedSize =>
        (size instanceof Api.PhotoSize || size instanceof Api.PhotoSizeProgressive || size instanceof Api.PhotoCachedSize)
        && size.w > 0 && size.h > 0)
      .reduce<typeof value.photo.sizes[number] | undefined>((largest, size) =>
        !largest || !('w' in largest) || size.w * size.h > largest.w * largest.h ? size : largest, undefined);
    return {
      kind: 'image',
      fileName: 'photo.jpg',
      mimeType: 'image/jpeg',
      size: Math.max(0, ...sizes),
      ...(dimensions && 'w' in dimensions ? { width: dimensions.w, height: dimensions.h } : {}),
    };
  }
  return null;
}

export type CrmForwardEntities = ReadonlyMap<string, Api.TypeUser | Api.TypeChat>;

export function crmForwardPeer(value: Api.Message, entities?: CrmForwardEntities) {
  const header = value.fwdFrom;
  if (!header || header.fromName) return undefined;
  const peerId = header.fromId ? getPeerId(header.fromId) : undefined;
  return (peerId ? entities?.get(peerId) ?? value._entities?.get(peerId) : undefined) ??
    value.forward?.sender ?? value.forward?.chat;
}

function crmForwardSource(
  value: Api.Message,
  source: Api.TypeUser | Api.TypeChat | undefined,
  avatars?: ReadonlyMap<string, ResolvedEmoji>,
): CrmForwardSource | undefined {
  const header = value.fwdFrom;
  if (!header) return undefined;
  const peerId = !header.fromName && header.fromId ? getPeerId(header.fromId) : undefined;
  const username = source instanceof Api.User || source instanceof Api.Channel
    ? source.username ?? source.usernames?.find((entry) => entry.active)?.username
    : undefined;
  const name = source instanceof Api.User
    ? [source.firstName, source.lastName].filter(Boolean).join(' ')
    : source instanceof Api.Channel || source instanceof Api.Chat ? source.title : undefined;
  const author = header.fromName || name || header.postAuthor;
  const photo = source instanceof Api.User || source instanceof Api.Channel || source instanceof Api.Chat
    ? source.photo
    : undefined;
  const avatarKey = peerId && (photo instanceof Api.UserProfilePhoto || photo instanceof Api.ChatPhoto)
    ? `${peerId}:${photo.photoId}`
    : undefined;
  const avatar = peerId ? avatars?.get(peerId) : undefined;
  return {
    date: new Date(header.date * 1000).toISOString(),
    ...(author ? { author: author.slice(0, 200) } : {}),
    ...(username ? { username } : {}),
    ...(username && source instanceof Api.Channel && header.channelPost ? { postId: header.channelPost } : {}),
    ...(peerId ? { peerId } : {}),
    ...(avatarKey ? { avatarKey } : {}),
    ...(avatar ? { avatarPresentation: avatar } : {}),
  };
}

function crmInlineLinks(markup?: Api.TypeReplyMarkup) {
  if (!(markup instanceof Api.ReplyInlineMarkup)) return [];
  return markup.rows.slice(0, 20).flatMap(({ buttons }) => {
    const links = buttons.slice(0, 8).flatMap((button) => {
      if (!('text' in button) || !button.text.trim()) return [];
      const url = button instanceof Api.KeyboardButtonUrl ? button.url : undefined;
      if (url !== undefined && (!/^https?:\/\//i.test(url) || url.length > 2048)) return [];
      const style = 'style' in button && button.style instanceof Api.KeyboardButtonStyle ? button.style : undefined;
      const icon = style?.icon?.toString();
      return [{
        text: button.text.slice(0, 200),
        ...(url ? { url } : { telegramOnly: true }),
        ...(style?.bgSuccess ? { style: 'success' } : style?.bgDanger ? { style: 'danger' } :
          style?.bgPrimary ? { style: 'primary' } : {}),
        ...(icon && /^\d{1,20}$/.test(icon) ? { iconCustomEmojiId: icon } : {}),
      }];
    });
    return links.length ? [links] : [];
  });
}

export function crmMessageMetadata(
  value: Api.Message,
  entitiesByPeer?: CrmForwardEntities,
  avatars?: ReadonlyMap<string, ResolvedEmoji>,
) {
  const entities = crmMessageEntities(value.entities, value.message);
  const reactions = crmMessageReactions(value.reactions);
  const media = crmMessageMedia(value.media);
  const reply =
    value.replyTo instanceof Api.MessageReplyHeader
      ? value.replyTo.replyToMsgId
      : undefined;
  const forwardPeer = crmForwardPeer(value, entitiesByPeer);
  const forwarded = crmForwardSource(value, forwardPeer, avatars);
  const forwardPresentationComplete =
    forwarded &&
    (!forwarded.peerId ||
      (avatars &&
        (forwardPeer instanceof Api.User ||
          forwardPeer instanceof Api.Chat ||
          forwardPeer instanceof Api.Channel) &&
        (!forwarded.avatarKey || forwarded.avatarPresentation)));
  const inlineLinks = crmInlineLinks(value.replyMarkup);
  const metadata = {
    ...(value.media ? { mediaType: value.media.className } : {}),
    ...(value.groupedId ? { albumId: value.groupedId.toString() } : {}),
    ...(entities.length ? { entities } : {}),
    ...(reactions.length ? { reactions } : {}),
    ...(media ? { media } : {}),
    ...(reply ? { replyToTelegramMessageId: reply } : {}),
    ...(value.noforwards ? { protectedContent: true } : {}),
    ...(forwarded
      ? {
          forwarded,
          telegramForwardVersion: forwardPresentationComplete
            ? CRM_FORWARD_PRESENTATION_VERSION
            : 2,
        }
      : {}),
    ...(inlineLinks.length ? { inlineLinks } : {}),
  };
  return Object.keys(metadata).length ? metadata : null;
}
