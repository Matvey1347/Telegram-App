import { Injectable } from '@nestjs/common';
import {
  Prisma,
  TelegramManagedPostOrigin,
  TelegramManagedPostStatus,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  normalizeTelegramPostMediaItems,
  type TelegramChannelAiPostingSummary,
  type TelegramPendingJoinRequestsCount,
} from '@telegram-system/shared';

export type TelegramChannelBookingSummary = {
  futureScheduledTotal: number;
  draftTotal: number;
  pendingJoinRequests: TelegramPendingJoinRequestsCount;
  lastScheduledAt: string | null;
  nextAvailableDate: string;
  bookedThroughDate: string | null;
  hasPostsToday?: boolean;
  aiPosting?: TelegramChannelAiPostingSummary;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const BOOKING_LOOKAHEAD_DAYS = 370;
const NON_CONTENT_SYSTEM_GROUP_KEYS = ['ADVERTISE', 'MUTUAL_PROMOTION'];

function createDateKeyFormatter(timezone: string) {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  }
  return (value: Date) => {
    const parts = Object.fromEntries(
      formatter
        .formatToParts(value)
        .filter((part) => part.type !== 'literal')
        .map((part) => [part.type, part.value]),
    );
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
}

function addCalendarDays(value: string, days: number) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function effectivePostTime(post: {
  scheduledAt: Date | null;
  publishedAt: Date | null;
}) {
  return (post.publishedAt ?? post.scheduledAt)?.getTime() ?? 0;
}

function isStandaloneSubscriptionEnding(post: {
  origin: TelegramManagedPostOrigin;
  remoteImportKey: string | null;
  title: string;
  text: string | null;
  imageUrls: string[];
  mediaItems?: unknown;
  buttonRows: unknown;
}) {
  if (
    post.origin !== TelegramManagedPostOrigin.TELEGRAM ||
    !post.remoteImportKey ||
    normalizeTelegramPostMediaItems(post.mediaItems, post.imageUrls).length >
      0 ||
    (Array.isArray(post.buttonRows)
      ? post.buttonRows.length > 0
      : post.buttonRows != null)
  ) {
    return false;
  }
  const content = (post.text || post.title).trim();
  return (
    content.length <= 180 &&
    /(?:https?:\/\/)?t\.me\//iu.test(content) &&
    /(?:підпиш|подпиш|subscribe|приєднуй|присоедин)/iu.test(content)
  );
}

@Injectable()
export class TelegramChannelBookingReadService {
  constructor(private readonly prisma: PrismaService) {}

  async summariesForChannels(
    workspaceId: string,
    channelIds: string[],
    now = new Date(),
    pendingJoinRequestsByChannel: ReadonlyMap<
      string,
      TelegramPendingJoinRequestsCount
    > = new Map(),
    {
      lookaheadDays = BOOKING_LOOKAHEAD_DAYS,
      includeToday = false,
      includeDraftCounts = true,
      includeAiPosting = false,
    } = {},
  ) {
    if (!channelIds.length) {
      return new Map<string, TelegramChannelBookingSummary>();
    }

    const horizon = new Date(now.getTime() + lookaheadDays * DAY_MS);
    // Two days safely covers the current local calendar day across DST shifts;
    // rows are narrowed to the workspace's actual "today" key below.
    const recentWindowStart = new Date(now.getTime() - 2 * DAY_MS);
    const [workspace, posts, draftCounts, aiPostingSettings] = await Promise.all([
      this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { timezone: true },
      }),
      this.prisma.telegramManagedPost.findMany({
        where: {
          workspaceId,
          telegramChannelId: { in: channelIds },
          // The channel-card horizon answers “how long is my content planned
          // for?”. Ads and mutual-promotion placements use managed posts too,
          // but must not make the content plan look longer than it is.
          adSalePlacements: { none: {} },
          mutualPromotionDelivery: { is: null },
          // `systemKey` is null for normal content groups. Do not use a
          // negated SQL predicate here: `NOT (NULL IN (...))` is NULL and
          // accidentally removes every regular content post.
          AND: [
            {
              OR: [
                { group: { is: null } },
                { group: { is: { systemKey: null } } },
                {
                  group: {
                    is: {
                      systemKey: { notIn: NON_CONTENT_SYSTEM_GROUP_KEYS },
                    },
                  },
                },
              ],
            },
          ],
          OR: [
            {
              status: TelegramManagedPostStatus.SCHEDULED,
              // The transport indicator covers the whole queue; the horizon
              // metrics are narrowed to their look-ahead window below.
              scheduledAt: {
                gt: recentWindowStart,
                ...(includeAiPosting ? {} : { lte: horizon }),
              },
            },
            {
              status: TelegramManagedPostStatus.PUBLISHED,
              publishedAt: { gt: recentWindowStart, lte: horizon },
            },
          ],
        },
        select: {
          telegramChannelId: true,
          status: true,
          scheduledAt: true,
          publishedAt: true,
          origin: true,
          remoteImportKey: true,
          title: true,
          text: true,
          imageUrls: true,
          mediaItems: true,
          buttonRows: true,
          group: { select: { systemKey: true } },
          ...(includeAiPosting ? {
            sourceType: true,
            scheduleMode: true,
            botOnlySchedule: true,
            telegramScheduledMessageIds: true,
          } : {}),
        },
        orderBy: [{ scheduledAt: 'asc' }, { publishedAt: 'asc' }],
      }),
      includeDraftCounts ? this.prisma.telegramManagedPost.groupBy({
        by: ['telegramChannelId'],
        where: {
          workspaceId,
          telegramChannelId: { in: channelIds },
          status: TelegramManagedPostStatus.DRAFT,
        },
        _count: { _all: true },
      }) : Promise.resolve([]),
      includeAiPosting ? this.prisma.$queryRaw<Array<{
        telegramChannelId: string;
        autopilotEnabled: boolean;
        mode: string;
        scheduleViaBot: boolean | null;
      }>>`
        SELECT "telegramChannelId", "autopilotEnabled", "mode",
               ("configuration"->'autopilotScheduleViaBot' = 'true'::jsonb) AS "scheduleViaBot"
        FROM "TelegramAiPostingSettings"
        WHERE "workspaceId" = ${workspaceId}
          AND "telegramChannelId" IN (${Prisma.join(channelIds)})
      ` : Promise.resolve([]),
    ]);
    const aiPostingSettingsByChannel = new Map(
      aiPostingSettings.map((settings) => [settings.telegramChannelId, settings] as const),
    );
    const timezone = workspace?.timezone || 'UTC';
    const toDateKey = createDateKeyFormatter(timezone);
    const firstPlanningDate = addCalendarDays(toDateKey(now), 1);
    const postsByChannel = new Map<string, typeof posts>();
    const draftTotalByChannel = new Map(
      draftCounts.map((row) => [row.telegramChannelId, row._count._all] as const),
    );
    for (const post of posts) {
      // Keep the semantic filter here as well. It protects the read model
      // when a Prisma adapter is replaced in tests and documents exactly what
      // “content planned” means for this summary.
      if (
        isStandaloneSubscriptionEnding(post) ||
        (post.group?.systemKey != null &&
          NON_CONTENT_SYSTEM_GROUP_KEYS.includes(post.group.systemKey))
      )
        continue;
      const rows = postsByChannel.get(post.telegramChannelId) ?? [];
      rows.push(post);
      postsByChannel.set(post.telegramChannelId, rows);
    }

    return new Map(
      channelIds.map((channelId) => {
        const relevantPosts = postsByChannel.get(channelId) ?? [];
        const futurePosts = relevantPosts
          .filter(
            (post) =>
              post.status === TelegramManagedPostStatus.SCHEDULED &&
              post.scheduledAt &&
              post.scheduledAt > now,
          )
          .sort(
            (left, right) =>
              (left.scheduledAt?.getTime() ?? 0) -
              (right.scheduledAt?.getTime() ?? 0),
          );
        const channelPosts = futurePosts.filter(
          (post) => post.scheduledAt && post.scheduledAt <= horizon,
        );
        const today = toDateKey(now);
        const postsToday = relevantPosts
          .filter((post) => {
            const effectiveDate = post.publishedAt ?? post.scheduledAt;
            return effectiveDate && toDateKey(effectiveDate) === today;
          })
          .sort(
            (left, right) => effectivePostTime(left) - effectivePostTime(right),
          );
        const occupiedDates = new Set(
          channelPosts.flatMap((post) =>
            post.scheduledAt ? [toDateKey(post.scheduledAt)] : [],
          ),
        );
        let nextAvailableDate = addCalendarDays(firstPlanningDate, lookaheadDays);
        for (let offset = 0; offset < lookaheadDays; offset += 1) {
          const candidate = addCalendarDays(firstPlanningDate, offset);
          if (!occupiedDates.has(candidate)) {
            nextAvailableDate = candidate;
            break;
          }
        }
        const bookedThroughDate =
          nextAvailableDate === firstPlanningDate
            ? postsToday.length
              ? today
              : null
            : addCalendarDays(nextAvailableDate, -1);
        const lastScheduledAt =
          channelPosts.at(-1)?.scheduledAt ??
          postsToday.at(-1)?.publishedAt ??
          postsToday.at(-1)?.scheduledAt ??
          null;
        let aiPosting: TelegramChannelAiPostingSummary | undefined;
        if (includeAiPosting) {
          const settings = aiPostingSettingsByChannel.get(channelId);
          const autopilot = settings?.autopilotEnabled && settings.mode === 'AUTOPILOT'
            ? 'ON'
            : settings?.autopilotEnabled && settings.mode === 'REVIEW'
              ? 'REVIEW'
              : 'OFF';
          const scheduledTransports = { BOT: 0, MTPROTO: 0, UNKNOWN: 0 };
          for (const post of futurePosts) {
            if (post.scheduleMode === 'TELEGRAM_NATIVE' || post.telegramScheduledMessageIds?.length) {
              scheduledTransports.MTPROTO++;
            } else if (post.scheduleMode === 'LOCAL' && post.botOnlySchedule) {
              scheduledTransports.BOT++;
            } else {
              scheduledTransports[post.sourceType ?? 'UNKNOWN']++;
            }
          }
          aiPosting = {
            autopilot,
            newAutopilotPostsRequireBot: autopilot === 'ON' && settings?.scheduleViaBot === true,
            scheduledTransports,
          };
        }
        return [
          channelId,
          {
            futureScheduledTotal: channelPosts.length,
            draftTotal: draftTotalByChannel.get(channelId) ?? 0,
            pendingJoinRequests:
              pendingJoinRequestsByChannel.get(channelId) ?? null,
            lastScheduledAt: lastScheduledAt?.toISOString() ?? null,
            nextAvailableDate,
            bookedThroughDate,
            ...(aiPosting ? { aiPosting } : {}),
            ...(includeToday ? { hasPostsToday: postsToday.length > 0 } : {}),
          },
        ];
      }),
    );
  }
}
