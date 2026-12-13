import type {
  PublicationNotificationChannel,
  PublicationNotificationLine,
  ResolvedEmoji,
} from '@telegram-system/shared';

const unicode = (value: string): ResolvedEmoji => ({ type: 'unicode', value });

export type PublicationCheckRow = PublicationNotificationChannel & {
  href?: string;
  published: number;
  planned: number;
};

// Telegram accepts 4096 visible characters and 100 custom emoji per message.
const CHECK_MESSAGE_TEXT_LIMIT = 3500;
const CHECK_MESSAGE_CHANNEL_LIMIT = 90;

/** Daily "published X of Y" report; channels that missed posts come first, in their own group. */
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
  const total = (red: boolean) =>
    ordered.filter((row) => missed(row) === red).length;
  const messages: {
    channelIds: string[];
    lines: PublicationNotificationLine[];
  }[] = [];
  let size = 0;
  ordered.forEach((row, index) => {
    const red = missed(row);
    const length = row.title.length + 48;
    let message = messages.at(-1);
    if (
      !message ||
      size + length > CHECK_MESSAGE_TEXT_LIMIT ||
      message.channelIds.length >= CHECK_MESSAGE_CHANNEL_LIMIT
    ) {
      message = {
        channelIds: [],
        lines: [
          {
            icon: unicode('🗓'),
            text: `Сверка публикаций · ${day}.${month}.${year}`,
            strong: true,
          },
        ],
      };
      messages.push(message);
      size = 0;
    }
    if (!message.channelIds.length || red !== missed(ordered[index - 1]))
      message.lines.push(
        { text: '' },
        {
          icon: unicode(red ? '🔴' : '🟢'),
          text: `${red ? 'Вышло не всё' : 'Всё вышло'} · ${total(red)}`,
          strong: true,
        },
      );
    const status = ` · ${red ? '🔴 ' : ''}вышло ${row.published} из ${row.planned} запланированных`;
    message.lines.push({
      icon: row.iconPresentation,
      text: row.title + status,
      parts: [
        { text: row.title, href: row.href, strong: red },
        { text: status },
      ],
    });
    message.channelIds.push(row.id);
    size += length;
  });
  return messages;
}
