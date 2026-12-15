import { Api } from 'telegram';

export type InviteMembershipEvent =
  | { kind: 'join'; userId: string; at: Date; link: string }
  | { kind: 'leave'; userId: string; at: Date };

/**
 * Reduces channel admin-log events to the two facts the per-link unsubscribe
 * rate needs: who joined through which invite link, and who left. Other
 * actions (plain joins, bans, edits) are ignored. Telegram returns newest
 * first; the result is oldest first (stable for equal seconds) so a leave
 * always follows its join.
 */
export function parseInviteMembershipEvents(
  events: readonly Api.ChannelAdminLogEvent[],
): InviteMembershipEvent[] {
  const parsed: InviteMembershipEvent[] = [];
  for (const event of [...events].reverse()) {
    if (event.userId == null || typeof event.date !== 'number') continue;
    const userId = String(event.userId);
    const at = new Date(event.date * 1000);
    const action = event.action;
    if (action instanceof Api.ChannelAdminLogEventActionParticipantJoinByInvite) {
      const link = (action.invite as { link?: unknown }).link;
      if (typeof link === 'string' && link) {
        parsed.push({ kind: 'join', userId, at, link });
      }
    } else if (action instanceof Api.ChannelAdminLogEventActionParticipantLeave) {
      parsed.push({ kind: 'leave', userId, at });
    }
  }
  return parsed.sort((a, b) => a.at.getTime() - b.at.getTime());
}
