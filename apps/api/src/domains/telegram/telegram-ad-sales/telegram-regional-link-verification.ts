import type { TelegramInvitePreviewService } from '@api/telegram/shared/invites/telegram-invite-preview.service';
import { readTelegramInviteTitle } from '@api/telegram/shared/invites/telegram-invite-page.service';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import { pageLeadOf } from './telegram-advertiser-own-channel';

const words = (value: string) =>
  value
    .normalize('NFKC')
    .toLocaleLowerCase()
    .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

/** Clients name a channel by its city, so the name may be whole words of the title: "Полтава" for "Полтава | Репортер". */
function titleHasName(title: string, name: string) {
  const expected = words(name);
  return (
    expected.length > 0 &&
    ` ${words(title).join(' ')} `.includes(` ${expected.join(' ')} `)
  );
}

/**
 * Telegram lets an account look at about twenty invites and then holds it for minutes.
 * The public page of the invite names the channel meanwhile, without proving its identity.
 */
async function inspectInvite(
  preview: TelegramInvitePreviewService,
  lead: string,
  workspaceId: string,
) {
  const result = await preview.inspect(lead, workspaceId);
  if (result.state !== 'flood' || !lead.startsWith('+')) return result;
  const title = await readTelegramInviteTitle(lead.slice(1));
  return title ? { state: 'unknown' as const, title } : result;
}

/** Resolve the real Telegram title before adding a channel to a regional grid. */
export async function inspectRegionalChannel(
  preview: TelegramInvitePreviewService | undefined,
  expectedTitle: string,
  url: string,
  workspaceId: string,
) {
  const lead = pageLeadOf(url);
  if (!preview || !lead) return { state: 'unknown' as const };
  const result = await inspectInvite(preview, lead, workspaceId);
  if (result.state !== 'known' && result.state !== 'unknown') return result;
  const canonical = (value: string) =>
    value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  if (
    expectedTitle.trim() &&
    result.title &&
    canonical(expectedTitle) !== canonical(result.title) &&
    !titleHasName(result.title, expectedTitle)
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
