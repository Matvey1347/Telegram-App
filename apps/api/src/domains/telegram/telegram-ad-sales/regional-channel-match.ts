import { ConflictException } from '@nestjs/common';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';

type Channel = { id: string; title: string; telegramChatId: string | null };
type Incoming = Omit<Channel, 'id'>;

/** Prefer Telegram identity; a title alone must never override a conflicting ID. */
export function findRegionalChannel(
  channels: Channel[],
  incoming: Incoming,
): string | null {
  const identity = normalizeTelegramChannelId(incoming.telegramChatId);
  const byId = identity
    ? channels.filter(
        (channel) =>
          normalizeTelegramChannelId(channel.telegramChatId) === identity,
      )
    : [];
  if (byId.length > 1)
    throw new ConflictException(
      'More than one client channel has this Telegram identity',
    );
  if (byId[0]) return byId[0].id;
  const normalize = (title: string) =>
    title.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  const matches = channels.filter((channel) => {
    const channelId = normalizeTelegramChannelId(channel.telegramChatId);
    return (
      normalize(channel.title) === normalize(incoming.title) &&
      (!identity || !channelId)
    );
  });
  if (matches.length > 1)
    throw new ConflictException('More than one client channel has this name');
  return matches[0]?.id ?? null;
}
