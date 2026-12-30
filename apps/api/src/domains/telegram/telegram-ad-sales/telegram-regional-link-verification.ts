import type { TelegramInvitePreviewService } from '@api/telegram/shared/invites/telegram-invite-preview.service';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import { pageLeadOf } from './telegram-advertiser-own-channel';

/** Resolve the real Telegram title before adding a channel to a regional grid. */
export async function inspectRegionalChannel(
  preview: TelegramInvitePreviewService | undefined,
  expectedTitle: string,
  url: string,
  workspaceId: string,
) {
  const lead = pageLeadOf(url);
  if (!preview || !lead) return { state: 'unknown' as const };
  const result = await preview.inspect(lead, workspaceId);
  if (result.state !== 'known' && result.state !== 'unknown') return result;
  const canonical = (value: string) =>
    value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  if (
    expectedTitle.trim() &&
    result.title &&
    canonical(expectedTitle) !== canonical(result.title)
  )
    return { state: 'mismatch' as const, title: result.title };
  return result;
}

/** A title cannot establish identity: only compare actual Telegram channel IDs. */
export async function verifyRegionalLink(
  preview: TelegramInvitePreviewService | undefined,
  channelId: string | null,
  url: string,
  workspaceId: string,
): Promise<
  | { state: 'match' | 'mismatch' | 'unknown' }
  | { state: 'invalid' }
  | { state: 'wait'; retryAfterSeconds: number }
  | { state: 'flood'; retryAfterSeconds: number }
> {
  const lead = pageLeadOf(url);
  if (!preview || !lead) return { state: 'unknown' };
  const result = await preview.identify(lead, workspaceId);
  if (result.state !== 'known') return result;
  if (!channelId) return { state: 'unknown' };
  const expected = normalizeTelegramChannelId(channelId);
  const actual = normalizeTelegramChannelId(result.channelId);
  return {
    state:
      !expected || !actual
        ? 'unknown'
        : actual === expected
          ? 'match'
          : 'mismatch',
  };
}
