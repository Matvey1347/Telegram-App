import { Api, helpers } from 'telegram';
import {
  parseInviteMembershipEvents,
  type InviteMembershipEvent,
} from './telegram-invite-membership-events';

type Invoke = (request: Api.channels.GetAdminLog) => Promise<unknown>;

/**
 * Reads joins and leaves from the channel admin log, newest first, a few pages
 * per run. Telegram keeps the log for about 48 hours, and every event has a
 * unique id, so a run that overlaps the previous one is harmless.
 */
export async function readInviteMembershipEvents(
  invoke: Invoke,
  channel: Api.TypeEntityLike,
  options: { limit?: number; maxPages?: number } = {},
): Promise<InviteMembershipEvent[]> {
  const limit = options.limit ?? 100;
  const maxPages = options.maxPages ?? 5;
  const collected: Api.ChannelAdminLogEvent[] = [];
  let maxId = helpers.returnBigInt(0);
  for (let page = 0; page < maxPages; page += 1) {
    const response = (await invoke(
      new Api.channels.GetAdminLog({
        channel,
        q: '',
        eventsFilter: new Api.ChannelAdminLogEventsFilter({
          join: true,
          leave: true,
        }),
        maxId,
        minId: helpers.returnBigInt(0),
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
  }
  return parseInviteMembershipEvents(collected);
}
