import { utcDateKey } from '../../telegram/telegram-ad-sales/domain/timezone';

export type SalesPlacement = {
  channelId: string;
  client: string;
  scheduledAt: Date;
  /** Already in Telegram: it takes its day, but nobody can move it. */
  published: boolean;
};

export type SalesChannel = { id: string; title: string; maxAdsPerDay: number };

export type ChannelAdLoad = {
  channel: SalesChannel;
  total: number;
  /** Day → ads of that day, earliest first. Every day of the window is present. */
  days: Map<string, SalesPlacement[]>;
  overloaded: string[];
};

const DAY = 86_400_000;

/** Calendar days of the workspace, starting today. */
export const loadDays = (now: Date, count: number, timezone: string) => {
  // Noon of a calendar day survives the clock change; the middle of a run may not.
  const today = Date.parse(`${utcDateKey(now, timezone)}T12:00:00.000Z`);
  return Array.from({ length: count }, (_, index) =>
    new Date(today + index * DAY).toISOString().slice(0, 10),
  );
};

/** Code counts the load day by day: an average would hide three ads on one day. */
export function channelAdLoad(
  channels: SalesChannel[],
  placements: SalesPlacement[],
  days: string[],
  timezone: string,
): ChannelAdLoad[] {
  return channels
    .map((channel) => {
      const byDay = new Map(
        days.map((day) => [day, [] as SalesPlacement[]] as const),
      );
      for (const placement of placements)
        if (placement.channelId === channel.id)
          byDay
            .get(utcDateKey(placement.scheduledAt, timezone))
            ?.push(placement);
      const lists = [...byDay.values()];
      for (const list of lists)
        list.sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());
      return {
        channel,
        total: lists.reduce((sum, list) => sum + list.length, 0),
        days: byDay,
        overloaded: days.filter(
          (day) => byDay.get(day)!.length > channel.maxAdsPerDay,
        ),
      };
    })
    .sort(
      (a, b) =>
        b.overloaded.length - a.overloaded.length ||
        b.total - a.total ||
        a.channel.title.localeCompare(b.channel.title),
    );
}

export type AdMove = {
  load: ChannelAdLoad;
  placement: SalesPlacement;
  from: string;
  /** Ads of the crowded day before any move. */
  count: number;
  /** The nearest day with room, or null when the window has none. */
  to: string | null;
};

/** Which ads to move so that no day holds more than the channel takes. */
export function adMoves(load: ChannelAdLoad, now: Date): AdMove[] {
  const days = [...load.days.keys()];
  const taken = new Map(days.map((day) => [day, load.days.get(day)!.length]));
  return load.overloaded.flatMap((from) => {
    const ads = load.days.get(from)!;
    const movable = ads.filter(
      ({ published, scheduledAt }) => !published && scheduledAt > now,
    );
    // The latest ones move: the client has had the least time to count on them.
    return movable
      .slice(-(ads.length - load.channel.maxAdsPerDay))
      .map((placement) => {
        const at = days.indexOf(from);
        const [to = null] = days
          // Today is too late to agree on a new time.
          .filter(
            (day, index) =>
              index > 0 && taken.get(day)! < load.channel.maxAdsPerDay,
          )
          .sort(
            (a, b) =>
              Math.abs(days.indexOf(a) - at) - Math.abs(days.indexOf(b) - at) ||
              b.localeCompare(a),
          );
        if (to) taken.set(to, taken.get(to)! + 1);
        return { load, placement, from, count: ads.length, to };
      });
  });
}
