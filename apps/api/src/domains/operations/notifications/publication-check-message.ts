import type {
  PublicationNotificationChannel,
  PublicationNotificationLine,
} from '@telegram-system/shared';
import { autopilotReportIcon } from './autopilot-report-icons';

export type PublicationCheckRow = PublicationNotificationChannel & {
  href?: string;
  published: number;
  planned: number;
};

// Telegram accepts 4096 visible characters and 100 custom emoji per message.
const CHECK_MESSAGE_TEXT_LIMIT = 3500;
const CHECK_MESSAGE_CHANNEL_LIMIT = 25;

type CheckMessage = {
  channelIds: string[];
  lines: PublicationNotificationLine[];
};

/**
 * Daily "published X of Y" report. Channels that missed posts come first, each
 * on its own line with the counts. Complete channels are listed in an
 * expandable quote with their avatars and counts.
 */
export function publicationCheckMessages(
  date: string,
  rows: PublicationCheckRow[],
) {
  const [year, month, day] = date.split('-');
  const missed = (row: PublicationCheckRow) => row.published < row.planned;
  const ordered = [
    ...rows.filter(missed),
    ...rows.filter((row) => !missed(row)),
  ];
  const groups: {
    channelIds: string[];
    red: PublicationCheckRow[];
    ok: PublicationCheckRow[];
  }[] = [];
  let size = 0;
  for (const row of ordered) {
    const red = missed(row);
    const length = Math.min(row.title.length, 1000) + 80;
    let group = groups.at(-1);
    if (
      !group ||
      size + length > CHECK_MESSAGE_TEXT_LIMIT ||
      group.channelIds.length >= CHECK_MESSAGE_CHANNEL_LIMIT
    ) {
      group = { channelIds: [], red: [], ok: [] };
      groups.push(group);
      size = 0;
    }
    (red ? group.red : group.ok).push(row);
    group.channelIds.push(row.id);
    size += length;
  }
  const missedCount = rows.filter(missed).length;
  const collapseMissed = missedCount >= 3;
  return groups.map(({ channelIds, red, ok }): CheckMessage => {
    const section = (
      icon: 'alert' | 'ok',
      title: string,
      count: number,
    ): PublicationNotificationLine[] => [
      { text: '' },
      {
        icon: autopilotReportIcon(icon),
        text:
          icon === 'ok'
            ? `${title} · ${count} из ${rows.length} каналов`
            : `${title} · ${count}`,
        strong: true,
      },
    ];
    return {
      channelIds,
      lines: [
        {
          icon: autopilotReportIcon('days'),
          text: `Сверка публикаций · ${day}.${month}.${year}`,
          strong: true,
        },
        ...(red.length ? section('alert', 'Вышло не всё', red.length) : []),
        ...red.map((row) => {
          const status = ` · вышло ${row.published} из ${row.planned}`;
          const title = row.title.slice(0, 1000);
          return {
            icon: row.iconPresentation,
            text: title + status,
            quote: collapseMissed,
            parts: [
              { text: title, href: row.href, strong: true },
              { text: status },
            ],
          };
        }),
        ...(ok.length
          ? section('ok', 'Всё вышло', rows.length - missedCount)
          : []),
        ...ok.map((row) => ({
          icon: row.iconPresentation,
          text: `${row.title.slice(0, 1000)} · вышло ${row.published} из ${row.planned}`,
          parts: [
            { text: row.title.slice(0, 1000), href: row.href },
            { text: ` · вышло ${row.published} из ${row.planned}` },
          ],
          quote: true,
        })),
      ],
    };
  });
}
