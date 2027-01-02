import type { PublicationNotificationChannel, PublicationNotificationLine, PublicationNotificationPart, ResolvedEmoji } from '@telegram-system/shared';
import { iconToResolvedEmoji, type ResolvedEmojiIconSource } from '../../../common/icons/resolved-emoji';
import {
  autopilotReportIcon,
  type AutopilotReportIcon,
} from './autopilot-report-icons';
import {
  autopilotErrorCountText,
  autopilotErrorText,
  type AutopilotReportErrors,
} from './autopilot-report-errors';

const iconSelect = { id: true, type: true, name: true, emoji: true, imageUrl: true } as const;

export const publicationNotificationChannelSelect = {
  id: true,
  title: true,
  username: true,
  avatarEmojiIcon: { select: iconSelect },
  presentationIcon: { select: iconSelect },
  publicInviteLink: { select: { url: true, isRevoked: true } },
  defaultInviteLink: { select: { url: true, isRevoked: true } },
} as const;

type ChannelSource = {
  id: string;
  title: string;
  username?: string | null;
  avatarEmojiIcon?: ResolvedEmojiIconSource | null;
  presentationIcon?: ResolvedEmojiIconSource | null;
  publicInviteLink?: { url: string; isRevoked?: boolean } | null;
  defaultInviteLink?: { url: string; isRevoked?: boolean } | null;
};


export function publicationNotificationChannel(channel: ChannelSource, includeOtherIcons = false) {
  const icons = [channel.presentationIcon, channel.avatarEmojiIcon]
    .map((icon) => iconToResolvedEmoji(icon));
  const iconPresentation = icons.find((icon) => icon?.type === 'unicode' && icon.telegramCustomEmojiId)
    ?? (includeOtherIcons ? icons.find((icon) => icon !== null) : null)
    ?? null;
  const title = channel.title
    .replace(/[#*0-9]\uFE0F?\u20E3|[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\uFE0F\u200D\u{E0020}-\u{E007F}]/gu, '')
    .replace(/\s+/g, ' ').trim().slice(0, 160) || 'Канал';
  const username = channel.username?.replace(/^@/, '');
  const href = [
    username && `https://t.me/${username}`,
    !channel.publicInviteLink?.isRevoked && channel.publicInviteLink?.url,
    !channel.defaultInviteLink?.isRevoked && channel.defaultInviteLink?.url,
  ].find((url): url is string => typeof url === 'string' && /^https:\/\/t\.me\/(?:\+|joinchat\/)?[A-Za-z0-9_-]+$/u.test(url));
  return {
    id: channel.id,
    title,
    iconPresentation: iconPresentation ? { ...iconPresentation, name: title } : null,
    href,
  };
}

/** Work done on the ChatGPT subscription inside the total: priced by API tariffs, not charged. */
export type AiSubscriptionShare = { cost: string; requests: number; failed: number };
export type AutopilotReportMetrics = AutopilotReportErrors & {
  generated: number;
  scheduled: number;
  skippedBrokenLinks?: number;
  rejectedRepeats?: number;
  scheduleMode?: string;
  coverageDays: number | null;
  /** Set only by a shared batch: YYYY-MM-DD in Kyiv and the slots left without a post. */
  coveredThrough?: string | null;
  openSlots?: number;
  readyDrafts: number;
  totalCost?: string | null;
  unknownCosts?: number;
  subscription?: AiSubscriptionShare;
  costBreakdown?: {
    successful: string;
    failed: string;
    shared: string;
    unknownByBucket: Record<'successful' | 'failed' | 'shared', number>;
  };
};

function scheduleTransportSuffix(...rows: AutopilotReportMetrics[]) {
  const modes = new Set(
    rows
      .filter(({ scheduled }) => scheduled > 0)
      .map(({ scheduleMode }) => scheduleMode),
  );
  for (const mode of modes) {
    if (mode !== 'LOCAL' && mode !== 'TELEGRAM_NATIVE' && mode !== 'MIXED')
      return '';
  }
  if (modes.size > 1 || modes.has('MIXED'))
    return ' · смешанно (Bot API + MTProto)';
  if (modes.has('LOCAL')) return ' · Bot API (локально)';
  if (modes.has('TELEGRAM_NATIVE')) return ' · MTProto (нативно)';
  return '';
}

/** `Покрытие · по 30.01 · открытых слотов · 0`; ordinary reports have no such line. */
function sharedCoverageText({ coveredThrough, openSlots }: AutopilotReportMetrics) {
  if (!coveredThrough) return null;
  const [, month, day] = coveredThrough.split('-');
  return `Покрытие без пропусков · по ${day}.${month} включительно · открытых слотов · ${openSlots ?? 0}`;
}

/** `Channel — Posts`: the channel link and a browser link to its posts in the service (not a Mini App). */
function channelHeading(
  channel: PublicationNotificationChannel & { href?: string },
  postsHref?: string,
): PublicationNotificationLine {
  const heading: PublicationNotificationLine = {
    text: channel.title,
    href: channel.href,
    icon: channel.iconPresentation,
    strong: true,
  };
  return postsHref
    ? {
        ...heading,
        parts: [
          { text: channel.title, href: channel.href, strong: true },
          { text: ' — ', strong: true },
          { text: 'Посты', href: postsHref },
        ],
      }
    : heading;
}

export function autopilotReportLines(
  channel: PublicationNotificationChannel & { href?: string },
  metrics?: AutopilotReportMetrics,
  postsHref?: string,
): PublicationNotificationLine[] {
  const heading = channelHeading(channel, postsHref);
  const failure = {
    icon: autopilotReportIcon('error'),
    text: 'Сбой автопилота',
    strong: true,
  };
  if (!metrics) return [heading, failure];
  const costs = metrics.costBreakdown;
  const quoted = (
    icon: AutopilotReportIcon,
    text: string,
    strong?: boolean,
  ): PublicationNotificationLine => ({
    icon: autopilotReportIcon(icon),
    text,
    strong,
    quote: true,
  });
  return [
    heading,
    // Top line: the total only. Everything else is hidden in one expandable quote.
    { ...quoted('costs', `Расходы · ${reportCost(metrics.totalCost, metrics.unknownCosts)}`, true), quote: false },
    ...subscriptionLines(metrics.subscription, true),
    // A killed run has no stock figures and no error: its saved work is still shown.
    ...(metrics.coverageDays === null && metrics.errorCount
      ? [{ ...failure, quote: true }]
      : [
          quoted('draft', `Сохранено черновиков · ${metrics.generated}`),
          quoted(
            'schedule',
            `В расписании · +${metrics.scheduled}${scheduleTransportSuffix(metrics)}`,
          ),
          ...(metrics.coverageDays === null ? [] : [{
            ...quoted('stock', `Запас · ${metrics.readyDrafts} · ${metrics.coverageDays} дн.`),
            parts: [
              { text: `Запас · ${metrics.readyDrafts} ` },
              { text: '', icon: autopilotReportIcon('draft') },
              { text: ` · ${metrics.coverageDays} дн.` },
            ],
          }]),
        ]),
    ...(sharedCoverageText(metrics) ? [quoted('days', sharedCoverageText(metrics)!)] : []),
    ...(metrics.skippedBrokenLinks ? [quoted('error', `Пропущено черновиков с неразрешёнными ссылками · ${metrics.skippedBrokenLinks}`)] : []),
    ...(metrics.rejectedRepeats ? [quoted('draft', `Отклонено почти повторов · ${metrics.rejectedRepeats}`)] : []),
    quoted('error', autopilotErrorText(metrics)),
    quoted(
      'costs',
      `Расходы на неудачные попытки · ${reportCost(costs?.failed, costs?.unknownByBucket.failed)}`,
    ),
    quoted(
      'planning',
      `Общее планирование · ${reportCost(costs?.shared, costs?.unknownByBucket.shared)}`,
    ),
  ];
}

/** Report of a batch a person ordered: it only prepares drafts, nothing is scheduled yet. */
export function manualGenerationReportLines(
  channel: PublicationNotificationChannel,
  run: {
    requested: number;
    generated: number;
    errorCodes: string[];
    totalCost: string;
    unknownCosts: number;
    subscription?: AiSubscriptionShare;
  },
): PublicationNotificationLine[] {
  return [
    channelHeading(channel),
    {
      icon: autopilotReportIcon(run.generated ? 'draft' : 'error'),
      text: run.generated
        ? `Посты сгенерированы · ${run.generated} из ${run.requested}`
        : 'Посты не сгенерированы',
      strong: true,
    },
    {
      icon: autopilotReportIcon('costs'),
      text: `Расходы · ${reportCost(run.totalCost, run.unknownCosts)}`,
    },
    ...subscriptionLines(run.subscription, false),
    ...(run.errorCodes.length
      ? [
          {
            icon: autopilotReportIcon('error'),
            text: autopilotErrorText({
              errorCount: run.errorCodes.length,
              errorCodes: run.errorCodes,
            }),
          },
        ]
      : []),
    ...(run.generated
      ? [{ text: 'Черновики ждут проверки в AI Posting' }]
      : []),
  ];
}

/** Telegram drops entities after the hundredth: a longer list keeps channel avatars and loses the line icons. */
const MAX_CHANNELS_WITH_ICONS = 9;
/** Beyond this even a heading and a quote per channel are too many: one line per channel. */
const MAX_CHANNELS_WITH_QUOTES = 17;
const MAX_COMPACT_CHANNELS = 35;

type CombinedReportItem = {
  channel: PublicationNotificationChannel;
  metrics: AutopilotReportMetrics;
  postsHref?: string;
};

/** One report for several channels: totals on top, then every channel with its own expandable quote. */
export function autopilotCombinedReportLines(
  items: CombinedReportItem[],
): PublicationNotificationLine[] {
  const sum = (pick: (m: AutopilotReportMetrics) => number) =>
    items.reduce((total, { metrics }) => total + pick(metrics), 0);
  const money = (pick: (m: AutopilotReportMetrics) => string | null | undefined) =>
    items.some(({ metrics }) => pick(metrics) == null)
      ? null
      : String(items.reduce((total, { metrics }) => total + Number(pick(metrics)), 0));
  const line = (text: string, icon?: AutopilotReportIcon, quote = true): PublicationNotificationLine => ({
    text, quote, strong: !quote, icon: icon ? autopilotReportIcon(icon) : undefined,
  });
  const channelLine = (text: string, icon: AutopilotReportIcon) =>
    line(text, items.length <= MAX_CHANNELS_WITH_ICONS ? icon : undefined);
  return [
    { text: `Автопилот · ${items.length} ${items.length < 5 ? 'канала' : 'каналов'}`, strong: true },
    line(`Расходы · ${reportCost(money((m) => m.totalCost), sum((m) => m.unknownCosts ?? 0))}`, 'costs', false),
    line(`Сохранено черновиков · ${sum((m) => m.generated)}`, 'draft', false),
    line(
      `В расписании · +${sum((m) => m.scheduled)}${scheduleTransportSuffix(...items.map(({ metrics }) => metrics))}`,
      'schedule',
      false,
    ),
    ...(sum((m) => m.skippedBrokenLinks ?? 0)
      ? [line(`Пропущено черновиков с неразрешёнными ссылками · ${sum((m) => m.skippedBrokenLinks ?? 0)}`, 'error')]
      : []),
    ...(sum((m) => m.rejectedRepeats ?? 0)
      ? [line(`Отклонено почти повторов · ${sum((m) => m.rejectedRepeats ?? 0)}`, 'draft', false)]
      : []),
    ...(items.some(({ metrics }) => metrics.openSlots !== undefined)
      ? [line(`Открытых слотов · ${sum((m) => m.openSlots ?? 0)}`, 'days', false)]
      : []),
    ...subscriptionLines({
      cost: String(items.reduce((total, { metrics }) => total + Number(metrics.subscription?.cost ?? 0), 0)),
      requests: sum((m) => m.subscription?.requests ?? 0),
      failed: sum((m) => m.subscription?.failed ?? 0),
    }, true),
    ...(sum((m) => m.errorCount)
      ? [line(autopilotErrorCountText(...items.map(({ metrics }) => metrics)), 'error')]
      : []),
    ...(items.every(({ metrics }) => metrics.costBreakdown)
      ? [
          line(`Расходы на неудачные попытки · ${reportCost(money((m) => m.costBreakdown?.failed), sum((m) => m.costBreakdown?.unknownByBucket.failed ?? 0))}`),
          line(`Общее планирование · ${reportCost(money((m) => m.costBreakdown?.shared), sum((m) => m.costBreakdown?.unknownByBucket.shared ?? 0))}`),
        ]
      : []),
    ...(items.length > MAX_CHANNELS_WITH_QUOTES ? compactChannelLines(items) : items.flatMap(({ channel, metrics, postsHref }) => [
      // The combined report never links the channel itself (its invite can carry an access token): only «Посты» is a link.
      channelHeading({ ...channel, href: undefined }, postsHref),
      // A collapsed quote shows its first three lines: what was made, planned and paid.
      channelLine(`Сохранено черновиков · ${metrics.generated}`, 'draft'),
      channelLine(`В расписании · +${metrics.scheduled}${scheduleTransportSuffix(metrics)}`, 'schedule'),
      channelLine(`Расходы · ${reportCost(metrics.totalCost, metrics.unknownCosts)}`, 'costs'),
      ...(metrics.coverageDays === null
        ? []
        : [channelLine(`Запас · ${metrics.readyDrafts} · ${metrics.coverageDays} дн.`, 'stock')]),
      ...(sharedCoverageText(metrics) ? [channelLine(sharedCoverageText(metrics)!, 'days')] : []),
      ...(metrics.errorCount ? [channelLine(autopilotErrorText(metrics), 'error')] : []),
    ])),
  ];
}

/** Many channels: one line each, and a counted rest so the text stays under Telegram's 4096 characters. */
function compactChannelLines(items: CombinedReportItem[]): PublicationNotificationLine[] {
  const rest = items.length - MAX_COMPACT_CHANNELS;
  return [
    ...items.slice(0, MAX_COMPACT_CHANNELS).map(({ channel, metrics, postsHref }) => {
      const title = channel.title.slice(0, 40);
      const details = ` · ${metrics.generated} · +${metrics.scheduled} в расписании · запас ${metrics.readyDrafts} · ${formatReportMoney(metrics.totalCost)}`;
      return { text: title + details, quote: true, parts: [{ text: title, href: postsHref }, { text: details }] };
    }),
    ...(rest > 0 ? [{ text: `И ещё каналов · ${rest}`, quote: true }] : []),
  ];
}

/** Whole cents; any non-zero amount stays visible as at least "<$0.01". */
export function formatReportMoney(amount: string | null | undefined) {
  const value = amount == null ? NaN : Number(amount);
  if (!Number.isFinite(value)) return 'уточняется';
  if (value <= 0) return '$0.00';
  return value < 0.005 ? '<$0.01' : `$${value.toFixed(2)}`;
}

function subscriptionLines(share: AiSubscriptionShare | undefined, quote: boolean): PublicationNotificationLine[] {
  if (!share?.requests) return [];
  return [{
    quote,
    text: `Из них подписка ChatGPT · ${formatReportMoney(share.cost)} по тарифам API, не списано${share.failed ? ` · не выполнила запросов · ${share.failed}` : ''}`,
  }];
}

/** Settled amount; unsettled operations are flagged, and never shown as a confirmed zero. */
function reportCost(amount: string | null | undefined, unknown = 0) {
  if (!unknown) return formatReportMoney(amount);
  return amount != null && Number(amount) > 0
    ? `${formatReportMoney(amount)} · есть неподтверждённые расходы`
    : formatReportMoney(null);
}

/** Heading plus every channel in one line (avatar + link), not one line per channel. */
export function coverageNotificationLines(
  days: number,
  channels: (PublicationNotificationChannel & { href?: string })[],
): PublicationNotificationLine[] {
  return [
    { icon: autopilotReportIcon(days === 0 ? 'error' : 'days'), text: days === 0 ? 'Сегодня нет публикаций' : `Запас публикаций · ${days} дн.`, strong: true },
    ...(days === 0
      ? channels.map(({ title, href, iconPresentation }) => ({ text: title, href, icon: iconPresentation, quote: true }))
      : channels.length
      ? [
          {
            text: channels.map(({ title }) => title).join(' · '),
            parts: channels.flatMap(({ title, href, iconPresentation }, index) => [
              ...(index ? [{ text: ' · ' }] : []),
              { text: title, href, icon: iconPresentation },
            ]),
          },
        ]
      : []),
  ];
}

function escape(value: string) {
  return value.replace(/[&<>"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]!);
}

function iconPrefix(icon?: ResolvedEmoji | null, iconFallback?: string) {
  const alt = escape(icon?.type === 'unicode' ? icon.value : iconFallback ?? '');
  const custom = icon?.type === 'unicode' && icon.telegramCustomEmojiId;
  return custom && /^\d+$/u.test(custom) ? `<tg-emoji emoji-id="${custom}">${alt}</tg-emoji>` : alt;
}

export function publicationNotificationHtml(lines: PublicationNotificationLine[]) {
  const rendered: string[] = [];
  let quoted: string[] = [];
  const flush = () => {
    if (quoted.length) rendered.push(`<blockquote expandable>${quoted.join('\n')}</blockquote>`);
    quoted = [];
  };
  for (const { text, icon, iconFallback, href, strong, parts, indent, quote } of lines) {
    const prefix = iconPrefix(icon, iconFallback);
    const content = parts ? parts.map(partHtml).join('') : lineContent(text, href, strong);
    const html = `${indent ? '   ' : ''}${prefix ? prefix + ' ' : ''}${content}`;
    if (quote) quoted.push(html);
    else {
      flush();
      rendered.push(html);
    }
  }
  flush();
  return rendered.join('\n');
}

function lineContent(text: string, href?: string, strong?: boolean) {
  const content = partHtml({ text, href });
  return strong ? `<b>${content}</b>` : content;
}

function partHtml({ text, href, strong, icon }: PublicationNotificationPart) {
  const escaped = escape(text);
  const content = strong ? `<b>${escaped}</b>` : escaped;
  const linked = href ? `<a href="${escape(href)}">${content}</a>` : content;
  return icon ? `${iconPrefix(icon)}${text ? ' ' + linked : ''}` : linked;
}
