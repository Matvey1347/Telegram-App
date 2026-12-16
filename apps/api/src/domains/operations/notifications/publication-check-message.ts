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
const CHECK_MESSAGE_CHANNEL_LIMIT = 90;

type CheckMessage = {
  channelIds: string[];
  lines: PublicationNotificationLine[];
};

/**
 * Daily "published X of Y" report. Channels that missed posts come first, each
 * on its own line with the counts. Complete channels are listed once, in one
 * line (avatar + link), and their counts hide in one expandable quote.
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
    const length = row.title.length * (red ? 1 : 2) + 32;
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
  return groups.map(({ channelIds, red, ok }): CheckMessage => {
    const section = (
      icon: 'alert' | 'ok',
      title: string,
      count: number,
    ): PublicationNotificationLine[] => [
      { text: '' },
      {
        icon: autopilotReportIcon(icon),
        text: `${title} · ${count}`,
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
          return {
            icon: row.iconPresentation,
            text: row.title + status,
            parts: [
              { text: row.title, href: row.href, strong: true },
              { text: status },
            ],
          };
        }),
        ...(ok.length ? section('ok', 'Всё вышло', ok.length) : []),
        ...(ok.length
          ? [
              {
                text: ok.map(({ title }) => title).join(' · '),
                parts: ok.flatMap((row, index) => [
                  ...(index ? [{ text: ' · ' }] : []),
                  {
                    text: row.title,
                    href: row.href,
                    icon: row.iconPresentation,
                  },
                ]),
              },
            ]
          : []),
        ...ok.map((row) => ({
          text: `${row.title} · вышло ${row.published} из ${row.planned}`,
          quote: true,
        })),
      ],
    };
  });
}
