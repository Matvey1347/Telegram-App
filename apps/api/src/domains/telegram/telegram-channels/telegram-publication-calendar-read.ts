import { wholeDealShares } from './telegram-publication-calendar-deal-share';
import { advertiserPhotoUrl } from '../telegram-crm/telegram-advertiser-photo.service';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Prisma, TelegramPublicationSlotKind } from '@prisma/client';
import type {
  TelegramPublicationPlanCalendar,
  TelegramPublicationPlanCalendarEvent,
  TelegramPublicationSlotOccurrence,
} from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { valueDatedMoney } from '../../../common/value-dated-money';
import {
  matchRecoveredPost,
  recoveryWhere,
  unlinkedSlots,
  type RecoverySlot,
} from '../../../common/vp-placement-recovery';
import {
  placementViews,
  POST_VIEWS_SELECT,
} from '../../../common/telegram-post-views';
import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';
import { readCalendarVpInflow } from './telegram-publication-calendar-vp-inflow';
import type { TelegramPublicationPlanCalendarQueryDto } from './telegram-publication-schedules.dto';
import {
  publicationScheduleLocalDateFormatter,
  publicationScheduleLocalDateParts,
  publicationScheduleOccurrenceAt,
  publicationScheduleTimeForDisplay,
} from './telegram-publication-schedule-times';

function postText(
  post: { text?: unknown; plainText?: unknown } | null | undefined,
) {
  const plain =
    typeof post?.plainText === 'string' ? post.plainText.trim() : '';
  return plain || (typeof post?.text === 'string' ? post.text.trim() : '');
}

export async function readTelegramPublicationCalendar(
  prisma: PrismaService,
  currencyConversion: CurrencyConversionService,
  workspaceId: string,
  query: TelegramPublicationPlanCalendarQueryDto,
): Promise<TelegramPublicationPlanCalendar> {
  const from = new Date(query.from);
  const to = new Date(query.to);
  if (!(from < to) || to.getTime() - from.getTime() > 62 * 86400000)
    throw new BadRequestException(
      'Calendar range must be positive and no longer than 62 days',
    );
  let assignments: Array<{
    channelId: string;
    selectionMode: string;
    selectedSlots: Array<{ slotId: string }>;
  }>;
  let schedule: {
    id: string;
    workspace: { timezone: string; primaryCurrency: string } | null;
    slots: Array<{
      id: string;
      title: string;
      kind: TelegramPublicationSlotKind;
      time: string;
    }>;
  } | null;
  if (query.scheduleId) {
    [assignments, schedule] = await Promise.all([
      prisma.telegramChannelPublicationScheduleAssignment.findMany({
        where: { workspaceId, scheduleId: query.scheduleId },
        select: {
          channelId: true,
          selectionMode: true,
          selectedSlots: { select: { slotId: true } },
        },
      }),
      prisma.telegramPublicationSchedule.findFirst({
        where: { id: query.scheduleId, workspaceId },
        select: {
          id: true,
          workspace: { select: { timezone: true, primaryCurrency: true } },
          slots: {
            where: { isActive: true, kind: 'AD' },
            select: { id: true, title: true, kind: true, time: true },
          },
        },
      }),
    ]);
  } else {
    // Resolve the same default used by the calendar selector while reading
    // the assignment and slot data in one request. This lets the initial
    // calendar request run alongside the schedule-list request.
    const defaultSchedule = await prisma.telegramPublicationSchedule.findFirst({
      where: { workspaceId },
      orderBy: [
        { isDefault: 'desc' },
        { channelAssignments: { _count: 'desc' } },
        { createdAt: 'asc' },
      ],
      select: {
        id: true,
        workspace: { select: { timezone: true, primaryCurrency: true } },
        slots: {
          where: { isActive: true, kind: 'AD' },
          select: { id: true, title: true, kind: true, time: true },
        },
        channelAssignments: {
          select: {
            channelId: true,
            selectionMode: true,
            selectedSlots: { select: { slotId: true } },
          },
        },
      },
    });
    schedule = defaultSchedule;
    assignments = defaultSchedule?.channelAssignments ?? [];
  }
  const channelIds = assignments.map((assignment) => assignment.channelId);
  const channelIdSet = new Set(channelIds);
  if (!schedule) {
    if (query.scheduleId)
      throw new NotFoundException('Publication schedule not found');
    return {
      scheduleId: null,
      channelIds: [],
      occurrencesByChannel: {},
      events: [],
    };
  }
  if (!channelIds.length)
    return {
      scheduleId: schedule.id,
      channelIds: [],
      occurrencesByChannel: {},
      events: [],
    };
  const selectedSlotIds = new Set<string>();
  for (const assignment of assignments) {
    if (assignment.selectionMode === 'FULL') {
      for (const slot of schedule.slots) selectedSlotIds.add(slot.id);
    } else {
      for (const selectedSlot of assignment.selectedSlots)
        selectedSlotIds.add(selectedSlot.slotId);
    }
  }
  const timezone = schedule.workspace?.timezone || 'UTC';
  const dateFormatter = publicationScheduleLocalDateFormatter(timezone);
  const calendarRows: TelegramPublicationSlotOccurrence[] = [];
  for (
    let cursor = new Date(
      Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()),
    );
    cursor <= to;
    cursor = new Date(cursor.getTime() + 86400000)
  ) {
    const localDate = publicationScheduleLocalDateParts(cursor, dateFormatter);
    for (const slot of schedule.slots) {
      if (!selectedSlotIds.has(slot.id)) continue;
      const scheduledAt = publicationScheduleOccurrenceAt(
        localDate,
        slot.time,
        timezone,
      );
      if (scheduledAt < from || scheduledAt >= to) continue;
      calendarRows.push({
        slotId: slot.id,
        scheduledAt: scheduledAt.toISOString(),
        title: slot.title,
        kind: slot.kind,
        time: publicationScheduleTimeForDisplay(slot.time),
        timezone,
        state: scheduledAt.getTime() <= Date.now() ? 'PAST' : 'AVAILABLE',
        postId: null,
        postTitle: null,
      });
    }
  }
  calendarRows.sort((left, right) =>
    left.scheduledAt.localeCompare(right.scheduledAt),
  );
  const [placements, crossPromotions] = await Promise.all([
    prisma.telegramAdSalePlacement.findMany({
      where: {
        workspaceId,
        telegramChannelId: { in: channelIds },
        status: { notIn: ['DRAFT', 'CANCELLED'] },
        scheduledAt: { gte: from, lt: to },
      },
      select: {
        id: true,
        telegramAdSaleId: true,
        updatedAt: true,
        telegramChannelId: true,
        scheduledAt: true,
        agreedPrice: true,
        currency: true,
        telegramChannel: { select: { photoUrl: true, title: true } },
        sale: {
          select: {
            title: true,
            advertiserName: true,
            createdAt: true,
            settlementCurrency: true,
            externalAgreedAmount: true,
            financeSkipped: true,
            dealKind: true,
            leadCount: true,
            placements: {
              where: { workspaceId },
              select: { id: true, status: true, agreedPrice: true, currency: true },
            },
            advertiser: {
              select: {
                avatarIcon: {
                  select: {
                    id: true,
                    type: true,
                    name: true,
                    emoji: true,
                    imageUrl: true,
                  },
                },
                telegramPhotoUrl: true,
                crmPeers: {
                  where: { photoUrl: { not: null } },
                  take: 1,
                  orderBy: { updatedAt: 'desc' },
                  select: { photoUrl: true },
                },
              },
            },
          },
        },
      },
    }),
    prisma.crossPromotionPlan.findMany({
      where: {
        workspaceId,
        publisherChannelIds: { hasSome: channelIds },
        status: { notIn: ['DRAFT', 'CANCELLED'] },
      },
      // Publisher-specific JSON timestamps cannot be range-indexed; keep this plan read bounded and filter placements below.
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: 250,
      select: {
        id: true,
        title: true,
        scheduledAt: true,
        publisherChannelIds: true,
        publicationPost: true,
        placementPostIds: true,
        targets: true,
        baselineTargetCounters: true,
        trackingEndsAt: true,
        advertiser: {
          select: {
            avatarIcon: {
              select: {
                id: true,
                type: true,
                name: true,
                emoji: true,
                imageUrl: true,
              },
            },
            telegramPhotoUrl: true,
            crmPeers: {
              where: { photoUrl: { not: null } },
              take: 1,
              orderBy: { updatedAt: 'desc' },
              select: { photoUrl: true },
            },
          },
        },
      },
    }),
  ]);
  const vpPlacements = crossPromotions.flatMap((plan) => {
    const post = plan.publicationPost as {
      iconId?: unknown;
      text?: unknown;
      plainText?: unknown;
      publisherPlacements?: Array<{
        telegramChannelId?: unknown;
        scheduledAt?: unknown;
      }>;
      publisherPublications?: Array<{
        id?: unknown;
        post?: { iconId?: unknown; text?: unknown; plainText?: unknown };
        placements?: Array<{
          telegramChannelId?: unknown;
          scheduledAt?: unknown;
        }>;
      }>;
    } | null;
    const placementGroups = post?.publisherPublications?.length
      ? post.publisherPublications.map((publication, index) => ({
          publicationId:
            typeof publication.id === 'string'
              ? publication.id
              : `publisher-publication-${index}`,
          iconId: publication.post?.iconId ?? post?.iconId,
          text: postText(publication.post ?? post),
          placements: publication.placements ?? [],
        }))
      : [
          {
            publicationId: 'legacy-publisher-publication',
            iconId: post?.iconId,
            text: postText(post),
            placements:
              post?.publisherPlacements ??
              plan.publisherChannelIds.map((telegramChannelId) => ({
                telegramChannelId,
                scheduledAt: plan.scheduledAt.toISOString(),
              })),
          },
        ];
    return placementGroups.flatMap(
      ({ publicationId, iconId, text, placements }) =>
        placements.flatMap((placement) => {
          const channelId =
            typeof placement.telegramChannelId === 'string'
              ? placement.telegramChannelId
              : null;
          const scheduledAt =
            typeof placement.scheduledAt === 'string'
              ? new Date(placement.scheduledAt)
              : null;
          if (
            !channelId ||
            !scheduledAt ||
            !Number.isFinite(scheduledAt.getTime())
          )
            return [];
          // Totals and the day count cover the whole VP, however much of it is on screen.
          const visible =
            channelIdSet.has(channelId) &&
            scheduledAt >= from &&
            scheduledAt < to;
          return [
            {
              plan,
              publicationId,
              channelId,
              scheduledAt,
              iconId,
              text,
              visible,
              unambiguous:
                placements.filter(
                  (item) => item.telegramChannelId === channelId,
                ).length === 1,
            },
          ];
        }),
    );
  });
  const visiblePlacements = vpPlacements.filter(({ visible }) => visible);
  const publicationGroupKey = (planId: string, publicationId: string) =>
    `${planId}:${publicationId}`;
  // Read only persisted observations for linked publisher deliveries. Group albums
  // as one placement (maximum message count), then sum observed placements.
  const deliveryLinks = vpPlacements.flatMap(
    ({ plan, publicationId, channelId, scheduledAt, unambiguous }) => {
      if (!Array.isArray(plan.placementPostIds)) return [];
      return plan.placementPostIds.flatMap((raw) => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
        const link = raw as {
          publicationId?: unknown;
          telegramChannelId?: unknown;
          managedPostId?: unknown;
        };
        const matchesPublication =
          link.publicationId === publicationId ||
          (publicationId === 'legacy-publisher-publication' &&
            link.publicationId == null);
        return matchesPublication &&
          link.telegramChannelId === channelId &&
          typeof link.managedPostId === 'string'
          ? [
              {
                key: publicationGroupKey(plan.id, publicationId),
                planId: plan.id,
                channelId,
                scheduledAt,
                unambiguous,
                managedPostId: link.managedPostId,
              },
            ]
          : [];
      });
    },
  );
  const links = deliveryLinks.filter(({ scheduledAt }) => scheduledAt.getTime() <= Date.now());
  const managedIds = [...new Set(links.map((link) => link.managedPostId))];
  // Suppress the whole response's view counts when either batch exceeds its
  // budget; returning a partial sum would imply complete observation.
  const managedPosts =
    managedIds.length && managedIds.length <= 500
      ? await prisma.telegramManagedPost.findMany({
          where: { workspaceId, id: { in: managedIds } },
          select: {
            id: true,
            telegramChannelId: true,
            telegramMessageIds: true,
            scheduledAt: true,
          },
        })
      : [];
  const managedById = new Map(managedPosts.map((post) => [post.id, post]));
  const postKeys: Array<{
    telegramChannelId: string;
    telegramMessageId: string;
  }> = [];
  let withinMessageBudget = managedIds.length <= 500;
  for (const post of managedPosts) {
    if (postKeys.length + post.telegramMessageIds.length > 1000) {
      withinMessageBudget = false;
      break;
    }
    for (const telegramMessageId of post.telegramMessageIds)
      postKeys.push({
        telegramChannelId: post.telegramChannelId,
        telegramMessageId,
      });
  }
  const observedPosts =
    withinMessageBudget && postKeys.length
      ? await prisma.telegramPost.findMany({
          where: { workspaceId, OR: postKeys },
          select: {
            telegramChannelId: true,
            telegramMessageId: true,
            ...POST_VIEWS_SELECT,
          },
        })
      : [];
  const viewsByMessage = new Map<string, number | null>(
    observedPosts.map(
      (post) =>
        [
          `${post.telegramChannelId}:${post.telegramMessageId}`,
          placementViews(post),
        ] as const,
    ),
  );
  const viewsByPublication = new Map<string, number>();
  const countedMessages = new Map<string, Set<string>>();
  for (const link of links) {
    const managed = managedById.get(link.managedPostId);
    if (
      !managed ||
      managed.telegramChannelId !== link.channelId ||
      (managed.scheduledAt
        ? managed.scheduledAt.getTime() !== link.scheduledAt.getTime()
        : !link.unambiguous)
    )
      continue;
    // One message counts once per VP, whichever publication links it; an album stays one placement.
    const counted = countedMessages.get(link.planId) ?? new Set<string>();
    countedMessages.set(link.planId, counted);
    const values: number[] = [];
    for (const messageId of managed.telegramMessageIds) {
      const messageKey = `${link.channelId}:${messageId}`;
      if (counted.has(messageKey)) continue;
      counted.add(messageKey);
      const value = viewsByMessage.get(messageKey);
      if (value != null) values.push(value);
    }
    if (values.length)
      viewsByPublication.set(
        link.key,
        (viewsByPublication.get(link.key) ?? 0) + Math.max(...values),
      );
  }
  // Placements whose managed post has no message id yet are found by exact
  // text, channel and time, the same way as in the promotion list.
  const now = Date.now();
  const slotsByPlan = new Map<string, Array<RecoverySlot & { key: string }>>();
  for (const {
    plan,
    publicationId,
    channelId,
    scheduledAt,
    text,
  } of vpPlacements) {
    if (!text || scheduledAt.getTime() > now) continue;
    slotsByPlan.set(plan.id, [
      ...(slotsByPlan.get(plan.id) ?? []),
      {
        key: publicationGroupKey(plan.id, publicationId),
        publicationId,
        telegramChannelId: channelId,
        instant: scheduledAt.getTime(),
        text,
      },
    ]);
  }
  const lostSlots = [...slotsByPlan].flatMap(([planId, slots]) => {
    const linked = [
      ...new Map(
        links
          .filter((link) => link.planId === planId)
          .map((link) => [link.managedPostId, link] as const),
      ).values(),
    ].flatMap((link) => {
      const managed = managedById.get(link.managedPostId);
      return managed?.telegramMessageIds.length
        ? [
            {
              publicationId: link.key.slice(planId.length + 1),
              telegramChannelId: link.channelId,
              at: managed.scheduledAt?.getTime() ?? null,
            },
          ]
        : [];
    });
    return unlinkedSlots(slots, linked).map((slot) => ({ ...slot, planId }));
  });
  if (lostSlots.length && lostSlots.length <= 100) {
    const recovered = await prisma.telegramPost.findMany({
      where: { workspaceId, OR: lostSlots.map(recoveryWhere) },
      select: {
        telegramChannelId: true,
        telegramMessageId: true,
        text: true,
        postDate: true,
        ...POST_VIEWS_SELECT,
      },
    });
    for (const slot of lostSlots) {
      const counted = countedMessages.get(slot.planId) ?? new Set<string>();
      countedMessages.set(slot.planId, counted);
      const match = matchRecoveredPost(slot, recovered, counted);
      const value = match ? placementViews(match) : null;
      if (!match) continue;
      counted.add(`${match.telegramChannelId}:${match.telegramMessageId}`);
      if (value != null)
        viewsByPublication.set(
          slot.key,
          (viewsByPublication.get(slot.key) ?? 0) + value,
        );
    }
  }
  const pastPlans = crossPromotions.filter((plan) =>
    visiblePlacements.some(
      (item) =>
        item.plan.id === plan.id && item.scheduledAt.getTime() <= Date.now(),
    ),
  );
  const inflowByPlan = await readCalendarVpInflow(
    prisma,
    workspaceId,
    pastPlans,
  );
  const vpIconIds = visiblePlacements.flatMap(({ iconId }) =>
    typeof iconId === 'string' ? [iconId] : [],
  );
  const icons = vpIconIds.length
    ? await prisma.icon.findMany({
        where: {
          id: { in: [...new Set(vpIconIds)] },
          OR: [{ workspaceId }, { workspaceId: null }],
        },
      })
    : [];
  const iconsById = new Map(icons.map((icon) => [icon.id, icon]));
  // Show the earliest delivery in each channel group so test placements and
  // their observations stay separate from live placements.
  // One VP is one card however many days and placements it has: every tile
  // carries the sum of all its placements, and says which day of the run it is.
  const localDay = (date: Date) => {
    const { year, month, day } = publicationScheduleLocalDateParts(
      date,
      dateFormatter,
    );
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  };
  const viewsByPlan = new Map<string, number>();
  for (const [key, views] of viewsByPublication) {
    const planId = key.slice(0, key.indexOf(':'));
    viewsByPlan.set(planId, (viewsByPlan.get(planId) ?? 0) + views);
  }
  const vpDaysByPlan = new Map<string, string[]>();
  for (const { plan, scheduledAt } of vpPlacements) {
    const days = vpDaysByPlan.get(plan.id) ?? [];
    const day = localDay(scheduledAt);
    if (!days.includes(day)) days.push(day);
    vpDaysByPlan.set(plan.id, days.sort());
  }
  // Keep the classic earliest tile. Attach the other deliveries so a time
  // change can also check publishers outside the selected schedule.
  const postsByDelivery = new Map(
    deliveryLinks.filter(link => link.unambiguous).map(link => [
      `${link.key}:${link.channelId}`, link.managedPostId,
    ]),
  );
  const deliveries = new Map<string, NonNullable<TelegramPublicationPlanCalendarEvent['deliveries']>>();
  for (const { plan, publicationId, channelId, scheduledAt, visible } of vpPlacements) {
    if (!visible && !plan.publisherChannelIds.includes(channelId)) continue;
    if (scheduledAt < from || scheduledAt >= to) continue;
    const key = `${publicationGroupKey(plan.id, publicationId)}:${localDay(scheduledAt)}`;
    const group = deliveries.get(key) ?? [];
    const managedPostId = postsByDelivery.get(
      `${publicationGroupKey(plan.id, publicationId)}:${channelId}`,
    );
    group.push({ channelId, scheduledAt: scheduledAt.toISOString(), managedPostId });
    deliveries.set(key, group);
  }
  const vpEventsByPublication = new Map<
    string,
    TelegramPublicationPlanCalendarEvent
  >();
  for (const {
    plan,
    publicationId,
    channelId,
    scheduledAt,
    iconId,
  } of visiblePlacements) {
    const key = `${publicationGroupKey(plan.id, publicationId)}:${localDay(scheduledAt)}`;
    const event: TelegramPublicationPlanCalendarEvent = {
      id: `${plan.id}:${publicationId}:${channelId}:${scheduledAt.toISOString()}`,
      channelId,
      scheduledAt: scheduledAt.toISOString(),
      title: plan.title,
      kind: 'VP',
      slotId: null,
      crossPromotionPlanId: plan.id,
      publicationId,
      deliveries: deliveries.get(key),
      crossPromotionDay: {
        index: vpDaysByPlan.get(plan.id)!.indexOf(localDay(scheduledAt)) + 1,
        count: vpDaysByPlan.get(plan.id)!.length,
      },
      observedViews: viewsByPlan.get(plan.id),
      observedRequests: inflowByPlan.get(plan.id)?.requests ?? undefined,
      observedSubscribers: inflowByPlan.get(plan.id)?.joined ?? undefined,
      avatarPresentation: iconToResolvedEmoji(
        plan.advertiser?.avatarIcon ??
          (typeof iconId === 'string' ? iconsById.get(iconId) : null),
      ),
      avatarUrl: advertiserPhotoUrl(plan.advertiser),
    };
    const earliest = vpEventsByPublication.get(key);
    if (!earliest || event.scheduledAt < earliest.scheduledAt)
      vpEventsByPublication.set(key, event);
  }
  const currency = query.displayCurrency ?? schedule.workspace?.primaryCurrency;
  const amountUnspecified = (sale: (typeof placements)[number]['sale']) =>
    sale.dealKind === 'LEADS' && sale.leadCount == null &&
    (sale.externalAgreedAmount == null || sale.externalAgreedAmount.isZero()) &&
    sale.placements.every((item) => item.agreedPrice.isZero());
  const deals = new Map<string, (typeof placements)[number]['sale']>();
  for (const { sale, telegramAdSaleId } of placements) {
    if (!sale.financeSkipped && !amountUnspecified(sale)) deals.set(telegramAdSaleId, sale);
  }
  const dealAmounts = currency
    ? await valueDatedMoney(
        currencyConversion,
        workspaceId,
        currency,
        [...deals].flatMap(([id, sale]) => {
          const amount =
            sale.externalAgreedAmount ??
            (sale.placements.every(
              (item) => item.currency === sale.settlementCurrency,
            )
              ? sale.placements.reduce<Prisma.Decimal | null>(
                  (total, item) =>
                    total?.add(item.agreedPrice) ?? item.agreedPrice,
                  null,
                )
              : null);
          return amount == null
            ? []
            : [
                {
                  id,
                  amount: amount.toString(),
                  currency: sale.settlementCurrency,
                  date: sale.createdAt,
                },
              ];
        }),
      )
    : undefined;
  const placementAmounts = currency
    ? await valueDatedMoney(
        currencyConversion,
        workspaceId,
        currency,
        placements
          .filter((placement) => deals.has(placement.telegramAdSaleId))
          .map((placement) => ({
            id: placement.id,
            amount: placement.agreedPrice.toString(),
            currency: placement.currency,
            date: placement.sale.createdAt,
          })),
      )
    : undefined;
  const shares = new Map(
    [...deals].flatMap(([id, sale]) => [...wholeDealShares(sale, dealAmounts?.get(id))]),
  );
  const rawEvents: TelegramPublicationPlanCalendarEvent[] = [
    ...placements.map((placement) => {
      const dealAmount = dealAmounts?.get(placement.telegramAdSaleId);
      return {
        id: placement.id,
        channelId: placement.telegramChannelId,
        scheduledAt: placement.scheduledAt.toISOString(),
        title:
          placement.sale.advertiserName ??
          placement.sale.title ??
          'Advertising',
        kind: 'AD' as const,
        slotId: null,
        adSaleId: placement.telegramAdSaleId,
        placementUpdatedAt: placement.updatedAt?.toISOString(),
        dealAmount,
        amountUnspecified: amountUnspecified(placement.sale),
        placementAmount: shares.get(placement.id) ?? placementAmounts?.get(placement.id),
        channelAvatarUrl: placement.telegramChannel?.photoUrl ?? null,
        channelTitle: placement.telegramChannel?.title ?? null,
        avatarPresentation: iconToResolvedEmoji(
          placement.sale.advertiser?.avatarIcon,
        ),
        avatarUrl: advertiserPhotoUrl(placement.sale.advertiser),
      };
    }),
    ...vpEventsByPublication.values(),
  ];
  // Promotions are already grouped by plan and publication. Preserve separate reservations with the same title.
  const events = [
    ...new Map(
      rawEvents.map((event) => [
        event.kind === 'VP'
          ? event.id
          : `${event.channelId}:${event.scheduledAt}:${event.kind}:${event.title}`,
        event,
      ]),
    ).values(),
  ].sort((left, right) => left.scheduledAt.localeCompare(right.scheduledAt));
  return {
    scheduleId: schedule.id,
    channelIds,
    occurrencesByChannel: channelIds[0]
      ? { [channelIds[0]]: calendarRows }
      : {},
    events,
  };
}
