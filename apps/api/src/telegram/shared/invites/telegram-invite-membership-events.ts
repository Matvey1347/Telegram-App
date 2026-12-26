import { Api } from 'telegram';

export type InviteMembershipEvent =
  | { kind: 'join'; eventId: string; userId: string; at: Date; link: string | null }
  | { kind: 'leave'; eventId: string; userId: string; at: Date };

/**
 * Reduces channel admin-log events to the two facts the per-link unsubscribe
 * rate needs: who joined through which invite link (directly or via an
 * approved join request), and who left. Other actions are ignored. Events are
 * returned oldest first by their admin-log id: ids are unique and monotonic,
 * while timestamps only have second precision.
 */
export function parseInviteMembershipEvents(
  events: readonly Api.ChannelAdminLogEvent[],
): InviteMembershipEvent[] {
  const parsed: InviteMembershipEvent[] = [];
  for (const event of events) {
    if (event.id == null || event.userId == null || typeof event.date !== 'number') continue;
    const base = {
      eventId: String(event.id),
      userId: String(event.userId),
      at: new Date(event.date * 1000),
    };
    const action = event.action;
    if (
      action instanceof Api.ChannelAdminLogEventActionParticipantJoinByInvite ||
      action instanceof Api.ChannelAdminLogEventActionParticipantJoinByRequest
    ) {
      const link = (action.invite as { link?: unknown } | null)?.link;
      parsed.push({ kind: 'join', ...base, link: typeof link === 'string' && link ? link : null });
    } else if (action instanceof Api.ChannelAdminLogEventActionParticipantJoin) {
      parsed.push({ kind: 'join', ...base, link: null });
    } else if (action instanceof Api.ChannelAdminLogEventActionParticipantInvite) {
      const participant = action.participant as { userId?: unknown };
      if (participant?.userId != null) {
        parsed.push({ kind: 'join', ...base, userId: String(participant.userId), link: null });
      }
    } else if (action instanceof Api.ChannelAdminLogEventActionParticipantLeave) {
      parsed.push({ kind: 'leave', ...base });
    }
  }
  return parsed.sort((a, b) => {
    const diff = BigInt(a.eventId) - BigInt(b.eventId);
    return diff < 0n ? -1 : diff > 0n ? 1 : 0;
  });
}
