import type { TelegramInvitePreviewService } from '@api/telegram/shared/invites/telegram-invite-preview.service';
import { pageLeadOf } from './telegram-advertiser-own-channel';

/** A title cannot establish identity: only compare actual Telegram channel IDs. */
export async function verifyRegionalLink(
  preview: TelegramInvitePreviewService | undefined,
  channelId: string | null,
  url: string,
  workspaceId: string,
): Promise<
  | { state: 'match' | 'mismatch' | 'unknown' }
  | { state: 'flood'; retryAfterSeconds: number }
> {
  const lead = pageLeadOf(url);
  if (!preview || !channelId || !lead) return { state: 'unknown' };
  const result = await preview.identify(lead, workspaceId);
  if (result.state !== 'known') return result;
  const bareId = (id: string) => id.replace(/^-100/, '');
  return {
    state:
      bareId(result.channelId) === bareId(channelId) ? 'match' : 'mismatch',
  };
}
