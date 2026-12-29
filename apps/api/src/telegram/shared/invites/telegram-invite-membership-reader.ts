import { Api, helpers } from 'telegram';
import {
  parseInviteMembershipEvents,
  type InviteMembershipEvent,
} from './telegram-invite-membership-events';

export type InviteMembershipRead = {
  events: InviteMembershipEvent[];
  /** Highest admin-log id seen, to resume after on the next run. */
  newestEventId: string | null;
  /** The page cap cut the read short: the caller must not move its position past the unread tail. */
  truncated: boolean;
  diagnostics: { pages: number; events: number; actions: Record<string, number> };
};

type Invoke = (request: Api.channels.GetAdminLog) => Promise<unknown>;

/**
 * Reads joins and leaves from the channel admin log, newest first, a few pages
 * per run, only the events after `minEventId`. Telegram keeps the log for about 48 hours, and every event has a
 * unique id, so a run that overlaps the previous one is harmless.
 */
export async function readInviteMembershipEvents(
  invoke: Invoke,
  channel: Api.TypeEntityLike,
  options: { limit?: number; maxPages?: number; minEventId?: string | null } = {},
): Promise<InviteMembershipRead> {
  const limit = options.limit ?? 100;
  // Telegram keeps ~48 h of log: 30 pages (3000 events) cover far more than a 6 h gap.
  const maxPages = options.maxPages ?? 30;
  const minId = helpers.returnBigInt(options.minEventId ?? 0);
  let truncated = false;
  let pages = 0;
  const collected: Api.ChannelAdminLogEvent[] = [];
  let maxId = helpers.returnBigInt(0);
  for (let page = 0; page < maxPages; page += 1) {
    pages += 1;
    const response = (await invoke(
      new Api.channels.GetAdminLog({
        channel,
        q: '',
        eventsFilter: new Api.ChannelAdminLogEventsFilter({
          join: true,
          leave: true,
          invite: true,
        }),
        maxId,
        minId,
        limit,
      }),
    )) as { events?: Api.TypeChannelAdminLogEvent[] };
    const events = (response.events ?? []).filter(
      (event): event is Api.ChannelAdminLogEvent =>
        event instanceof Api.ChannelAdminLogEvent || 'action' in event,
    );
    if (!events.length) break;
    collected.push(...events);
    maxId = helpers.returnBigInt(events[events.length - 1].id);
    if (events.length < limit) break;
    if (page === maxPages - 1) truncated = true;
  }
  const newest = collected.reduce<bigint | null>((max, event) => {
    const id = BigInt(String(event.id));
    return max === null || id > max ? id : max;
  }, null);
  const actions: Record<string, number> = {};
  for (const event of collected) {
    const raw = event.action?.className;
    const name = typeof raw === 'string' && /^ChannelAdminLogEventAction[A-Za-z0-9]+$/.test(raw) ? raw : 'Unknown';
    actions[name] = (actions[name] ?? 0) + 1;
  }
  return {
    events: parseInviteMembershipEvents(collected),
    newestEventId: newest === null ? null : String(newest),
    truncated,
    diagnostics: { pages, events: collected.length, actions },
  };
}
