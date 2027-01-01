import { BadRequestException } from '@nestjs/common';
import {
  ADVERTISE_SYSTEM_GROUP_KEY,
  MUTUAL_PROMOTION_SYSTEM_GROUP_KEY,
} from './telegram-channels.internal';
import { buildChannelSourceHealth } from './channel-source-health';
import { Prisma } from '@prisma/client';
import type {
  DashboardPublication,
  TelegramDashboardCalendar,
} from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { calculateAdPlacementDeleteAt } from '../telegram-ad-sales/domain/sales-text';
import { readDealAdvertisedChannels } from '../telegram-ad-sales/telegram-advertised-channel';
import { withOwnPosts } from '../telegram-ad-sales/telegram-ad-sales-own-posts';
import { settleSale } from '../telegram-ad-sales/domain/sale-settlement';
import { readCarriedTops } from './telegram-dashboard-carried-tops';
import { readProtectedHistory } from './telegram-dashboard-protected-history';
import {
  partnerPresenter,
  partnerSelect,
  readDashboardPromotions,
  readUsualViews,
} from './telegram-dashboard-promotions';
import type { TelegramPublicationOccurrenceQueryDto } from './telegram-publication-schedules.dto';

// Compare minute-based promises without treating a few seconds of delivery lag as a breach.
const DELIVERY_TOLERANCE_MS = 30_000;

type Message = {
  id: string;
  telegramChannelId: string;
  telegramMessageId: string;
  postDate: Date;
  title: string;
  album: string | null;
};

const saleSelect = {
  title: true,
  advertiserName: true,
  advertiserTelegram: true,
  advertiser: { select: partnerSelect },
  financeSkipped: true,
  dealKind: true,
  leadUnitPrice: true,
  leadCount: true,
  settlementCurrency: true,
  placements: { select: { agreedPrice: true } },
  payments: { where: { status: 'ACTIVE' }, select: { amount: true } },
} satisfies Prisma.TelegramAdSaleSelect;

/** The deal's own rule: nothing received is unpaid, unless the deal was agreed as free. */
function isSalePaid(
  sale: Prisma.TelegramAdSaleGetPayload<{ select: typeof saleSelect }>,
) {
  if (!sale.payments.length) return sale.financeSkipped;
  const agreed = Prisma.Decimal.sum(
    0,
    ...sale.placements.map((p) => p.agreedPrice),
  );
  const paid = Prisma.Decimal.sum(0, ...sale.payments.map((p) => p.amount));
  return (
    paid.gt(0) &&
    settleSale({ dealKind: sale.dealKind, paid, agreed }).outstanding.lte(0)
  );
}

export async function readDashboardCalendar(
  db: PrismaService,
  workspaceId: string,
  adSlotsByChannel: TelegramDashboardCalendar['adSlotsByChannel'],
  query: TelegramPublicationOccurrenceQueryDto,
  access: { sales: boolean; promotions: boolean },
): Promise<TelegramDashboardCalendar> {
  const canReadSales = access.sales;
  const ids = Object.keys(adSlotsByChannel);
  const from = new Date(query.from),
    to = new Date(query.to);
  // Include overnight coverage without returning lookahead rows to the client.
  const range = { gte: from, lt: new Date(+to + 2 * 86400000) };
  const scope = { workspaceId, telegramChannelId: { in: ids } };
  const limit = 5000;
  const seesAll = canReadSales && access.promotions;
  const [channels, adRows, managed, history, carriedTops] = await Promise.all([
    db.telegramChannel.findMany({
      where: { workspaceId, id: { in: ids } },
      select: {
        id: true,
        autoSyncEnabled: true,
        syncIncludePostMetrics: true,
        postsSyncFrom: true,
        syncSourceStates: { where: { source: 'syncIncludePostMetrics' } },
      },
    }),
    db.telegramAdSalePlacement.findMany({
      where: {
        ...scope,
        status: { notIn: ['CANCELLED', 'DRAFT', 'MISSED'] },
        OR: [{ scheduledAt: range }, { publishedAt: range }],
      },
      take: limit + 1,
      select: {
        status: true,
        workspaceId: true,
        managedPostId: true,
        telegramPostId: true,
        managedPost: { select: { workspaceId: true, telegramChannelId: true } },
        telegramPost: {
          select: { workspaceId: true, telegramChannelId: true },
        },
        id: true,
        telegramChannelId: true,
        telegramAdSaleId: true,
        // Read below only with access to sales; the cast keeps the row type exact.
        sale: (canReadSales && { select: saleSelect }) as {
          select: typeof saleSelect;
        },
        agreedPrice: true,
        currency: true,
        expectedViews: true,
        publishedAt: true,
        scheduledAt: true,
        deletedAt: true,
        plannedDeleteAt: true,
        topDurationMinutesSnapshot: true,
        feedDurationHoursSnapshot: true,
        deleteAfterHoursSnapshot: true,
        isPermanentSnapshot: true,
      },
    }),
    db.telegramManagedPost.findMany({
      where: {
        ...scope,
        OR: [
          { status: { in: ['SCHEDULED', 'PUBLISHING'] }, scheduledAt: range },
          // It will still go out, so it holds its time.
          {
            status: 'FAILED',
            deliveryNextAttemptAt: { not: null },
            scheduledAt: range,
          },
          { publishedAt: range },
        ],
      },
      take: limit + 1,
      select: {
        id: true,
        telegramChannelId: true,
        title: true,
        scheduledAt: true,
        publishedAt: true,
        status: true,
        deleteAt: true,
        telegramRemoteStatus: true,
        telegramMessageIds: true,
        telegramPostId: true,
        group: { select: { systemKey: true } },
        mutualPromotionDelivery: {
          select: {
            folderPostId: true,
            folderPost: {
              select: {
                scheduledAt: true,
                folder: { select: { title: true } },
              },
            },
          },
        },
      },
    }),
    db.$queryRaw<Message[]>`
      SELECT id, "telegramChannelId", "telegramMessageId", "postDate", left(text, 120) AS title,
        "rawMessage"->>'groupedId' AS album FROM "TelegramPost"
      WHERE "workspaceId" = ${workspaceId} AND "telegramChannelId" IN (${Prisma.join(ids)})
        AND "postDate" >= ${from} AND "postDate" < ${range.lt} ORDER BY "postDate", id LIMIT ${limit + 1}`,
    canReadSales ? readCarriedTops(db, workspaceId, ids, from) : [],
  ]);
  const ads = adRows.map(withOwnPosts);
  if ([ads, managed, history].some((rows) => rows.length > limit))
    throw new BadRequestException(
      'Select fewer channels or a shorter calendar range',
    );
  // Without the right a reader learns only that a slot is taken: no deal, exact time or kind.
  const canSee = (kind: DashboardPublication['kind']) =>
    kind === 'CONTENT' || (kind === 'AD' ? canReadSales : access.promotions);
  // Messages and posts of a sale or a VP this reader may not see, whatever links them.
  const guarded = seesAll
    ? []
    : await readProtectedHistory(db, workspaceId, ids, from, range.lt, managed);
  const hidden = guarded.filter((m) => !canSee(m.kind));
  const byStored = new Map(hidden.map((m) => [m.id, m.kind]));
  const byNumber = new Map(
    hidden.map((m) => [
      m.telegramChannelId + ':' + m.telegramMessageId,
      m.kind,
    ]),
  );
  const hiddenKind = (post: (typeof managed)[number]) =>
    byStored.get(post.telegramPostId ?? '') ??
    post.telegramMessageIds
      .map((id) => byNumber.get(post.telegramChannelId + ':' + id))
      .find(Boolean);

  const isVp = (post: (typeof managed)[number]) =>
    post.group?.systemKey === MUTUAL_PROMOTION_SYSTEM_GROUP_KEY ||
    Boolean(post.mutualPromotionDelivery);
  const vps = managed.filter(isVp);
  const [promotions, usualViews, presentPartner] = await Promise.all([
    readDashboardPromotions(
      db,
      workspaceId,
      vps.map((post) => post.id),
      access.promotions,
    ),
    readUsualViews(db, workspaceId, [
      ...new Set(
        access.promotions ? vps.map((post) => post.telegramChannelId) : [],
      ),
    ]),
    partnerPresenter(canReadSales ? ads.map((ad) => ad.sale.advertiser) : []),
  ]);
  const linked = new Set(ads.map((a) => a.managedPostId));
  // The sale of a post in the range may itself be dated outside it.
  const sold = new Set(
    canReadSales || !managed.length
      ? []
      : (
          await db.telegramAdSalePlacement.findMany({
            where: {
              workspaceId,
              managedPostId: { in: managed.map((post) => post.id) },
            },
            select: { managedPostId: true },
          })
        ).map((placement) => placement.managedPostId),
  );
  const kindOf = (post: (typeof managed)[number]) =>
    hiddenKind(post) ??
    (linked.has(post.id) || sold.has(post.id)
      ? 'AD'
      : isVp(post)
        ? 'VP'
        : post.group?.systemKey === ADVERTISE_SYSTEM_GROUP_KEY
          ? 'AD'
          : 'CONTENT');
  const promotionOf = (post: (typeof managed)[number]) => {
    const folder = post.mutualPromotionDelivery;
    if (!folder) return promotions.get(post.id) ?? null;
    const name = folder.folderPost.folder.title;
    return {
      id: `folder:${folder.folderPostId}`,
      partner: { name, username: null, photoUrl: null },
      arrivals: null,
      plannedAt: folder.folderPost.scheduledAt,
    };
  };

  const publications: DashboardPublication[] = [];
  const byId = new Map(managed.map((p) => [p.id, p]));
  // By the minute: a post comes out a few seconds after its slot begins.
  const slotKey = (channelId: string, at: string) =>
    channelId + ':' + at.slice(0, 16);
  // A channel can have two ad slots in one minute: each of them is taken.
  const slots = new Map<string, (typeof adSlotsByChannel)[string]>();
  for (const [id, rows] of Object.entries(adSlotsByChannel))
    for (const row of rows) {
      const place = slotKey(id, row.scheduledAt);
      slots.set(place, [...(slots.get(place) ?? []), row]);
    }
  const occupy = (
    channelId: string,
    at: string,
    kind: DashboardPublication['kind'],
    postId: string | null,
    postTitle: string,
  ) => {
    for (const slot of slots.get(slotKey(channelId, at)) ?? []) {
      slot.state = 'OCCUPIED';
      // Something hidden in the minute of a post the reader sees leaves that post named.
      if (canSee(kind)) Object.assign(slot, { postId, postTitle });
    }
  };
  // The board's slots come without reservations. Should a caller pass named ones,
  // a name stays only where this reader may see the post.
  for (const slot of [...slots.values()].flat()) {
    const post = byId.get(slot.postId ?? '');
    if (post ? !canSee(kindOf(post)) : !seesAll)
      Object.assign(slot, { postId: null, postTitle: null });
  }
  const mirrored = new Set([...ads, ...managed].map((p) => p.telegramPostId));
  const byPost = new Map(history.map((m) => [m.id, m.postDate]));
  const byMessage = new Map(
    history.map((m) => [
      m.telegramChannelId + ':' + m.telegramMessageId,
      m.postDate,
    ]),
  );
  const messages = new Set<string>();
  const missing = (status?: string) =>
    status === 'AUTO_DELETED' || status === 'MISSING';
  for (const post of managed) {
    const channelId = post.telegramChannelId;
    // A deletion can outlive the local publication timestamp. Keep a linked Telegram observation.
    post.publishedAt ??= byPost.get(post.telegramPostId ?? '') ?? null;
    for (const id of post.telegramMessageIds) {
      const key = channelId + ':' + id;
      messages.add(key);
      post.publishedAt ??= byMessage.get(key) ?? null;
    }
    if (
      linked.has(post.id) ||
      (!post.publishedAt && missing(post.telegramRemoteStatus))
    )
      continue;
    const at = (post.publishedAt ?? post.scheduledAt)!.toISOString();
    const kind = kindOf(post);
    const vp = kind === 'VP' ? promotionOf(post) : null;
    // Publishing clears the post's own time. One sent before its plan stands where it came out.
    const planned =
      vp?.plannedAt && post.publishedAt && vp.plannedAt <= post.publishedAt
        ? vp.plannedAt
        : null;
    publications.push({
      id: post.id,
      channelId,
      title: post.title,
      at,
      scheduledAt: (post.scheduledAt ?? planned)?.toISOString() ?? null,
      kind,
      managedPostId: post.id,
      ...(kind === 'VP' && {
        promotion: vp && {
          id: vp.id,
          partner: vp.partner,
          arrivals: vp.arrivals,
        },
        expectedViews: usualViews.get(channelId) ?? null,
      }),
      status: post.publishedAt
        ? 'PUBLISHED'
        : post.status === 'PUBLISHING'
          ? 'PUBLISHING'
          : 'SCHEDULED',
    });
  }
  // Suppress the whole album even when only a later member is linked.
  const key = (m: Pick<Message, 'id' | 'telegramChannelId' | 'album'>) =>
    m.telegramChannelId + ':' + (m.album || 'post:' + m.id);
  // History rows of a sale or a VP this reader may not see: they keep their real kind,
  // so they take a slot and end a top, and leave with the rest of that kind.
  const secret = new Map(hidden.map((m) => [key(m), m.kind]));
  const seen = new Set(
    history
      .filter(
        (m) =>
          mirrored.has(m.id) ||
          messages.has(m.telegramChannelId + ':' + m.telegramMessageId),
      )
      .map(key),
  );
  for (const m of history) {
    if (seen.has(key(m))) continue;
    seen.add(key(m));
    publications.push({
      id: m.id,
      channelId: m.telegramChannelId,
      title: m.title ?? '',
      kind: secret.get(key(m)) ?? 'CONTENT',
      managedPostId: null,
      at: m.postDate.toISOString(),
      status: 'PUBLISHED',
    });
  }
  const timed = ads.map((ad) => {
    const post = ad.managedPostId ? byId.get(ad.managedPostId) : null;
    const published =
      ad.publishedAt ??
      post?.publishedAt ??
      byPost.get(ad.telegramPostId ?? '');
    const at = published ?? ad.scheduledAt;
    const channelId = ad.telegramChannelId;
    const title = canReadSales ? (ad.sale.title ?? ad.sale.advertiserName) : '';
    occupy(
      channelId,
      ad.scheduledAt.toISOString(),
      'AD',
      ad.managedPostId,
      title,
    );
    const publishing = post?.status === 'PUBLISHING';
    const scheduled = ad.status === 'SCHEDULED' || post?.status === 'SCHEDULED';
    if (
      published ||
      ((publishing || scheduled) && !missing(post?.telegramRemoteStatus))
    )
      publications.push({
        id: ad.id,
        channelId,
        title,
        at: at.toISOString(),
        managedPostId: ad.managedPostId,
        kind: 'AD',
        status: published
          ? 'PUBLISHED'
          : publishing
            ? 'PUBLISHING'
            : 'SCHEDULED',
      });
    return { ad, channelId, at, published, title, post };
  });
  publications.sort((a, b) => a.at.localeCompare(b.at));
  for (const p of publications)
    for (const at of [p.scheduledAt, p.at])
      if (at) occupy(p.channelId, at, p.kind, p.id, p.title);
  const coverage = new Map(
    channels.map((c) => {
      const source = buildChannelSourceHealth(c).syncIncludePostMetrics;
      return [
        c.id,
        {
          from: c.postsSyncFrom ?? new Date(0),
          to: source.status === 'ok' ? Date.parse(source.lastSuccessAt!) : 0,
        },
      ];
    }),
  );
  const advertisedChannels = await readDealAdvertisedChannels(
    db,
    workspaceId,
    canReadSales
      ? timed
          .filter(
            ({ ad, at }) =>
              ad.sale.dealKind === 'LEADS' &&
              ((at >= from && at < to) ||
                (ad.scheduledAt >= from && ad.scheduledAt < to)),
          )
          .map(({ ad }) => ad.id)
      : [],
  );
  const leadsSaleIds = [
    ...new Set(
      canReadSales
        ? timed
            .filter(
              ({ ad, at }) =>
                ad.sale.dealKind === 'LEADS' &&
                ((at >= from && at < to) ||
                  (ad.scheduledAt >= from && ad.scheduledAt < to)),
            )
            .map(({ ad }) => ad.telegramAdSaleId)
        : [],
    ),
  ];
  const compositionRows = leadsSaleIds.length
    ? await db.telegramAdSalePlacement.findMany({
        where: {
          workspaceId,
          telegramAdSaleId: { in: leadsSaleIds },
          status: { not: 'CANCELLED' },
          telegramChannel: { workspaceId },
          sale: { workspaceId },
        },
        select: {
          telegramAdSaleId: true,
          telegramChannelId: true,
          network: { select: { id: true, workspaceId: true } },
        },
        take: limit + 1,
      })
    : [];
  const compositions = new Map<string, Set<string>>();
  const assignments = new Map<
    string,
    Map<string, { channelId: string; networkId: string }>
  >();
  for (const row of compositionRows) {
    const ids = compositions.get(row.telegramAdSaleId) ?? new Set<string>();
    ids.add(row.telegramChannelId);
    compositions.set(row.telegramAdSaleId, ids);
    if (row.network?.workspaceId === workspaceId) {
      const byChannel =
        assignments.get(row.telegramAdSaleId) ??
        new Map<string, { channelId: string; networkId: string }>();
      const assignment = {
        channelId: row.telegramChannelId,
        networkId: row.network.id,
      };
      byChannel.set(
        JSON.stringify([assignment.channelId, assignment.networkId]),
        assignment,
      );
      assignments.set(row.telegramAdSaleId, byChannel);
    }
  }
  const advertised = new Map<string, string[]>();
  for (const channel of advertisedChannels)
    for (const id of channel.placementIds)
      advertised.set(id, [...(advertised.get(id) ?? []), channel.title]);
  const now = Date.now();
  const placements: TelegramDashboardCalendar['placements'] = [];
  // Sweep backwards once so lookahead is channel-local and linear after sorting.
  let index = publications.length - 1;
  const upcoming = new Map<string, DashboardPublication>();
  for (const { ad, channelId, at, published, title, post } of canReadSales
    ? timed.sort((a, b) => +b.at - +a.at)
    : []) {
    if (
      (at >= to || at < from) &&
      (ad.scheduledAt >= to || ad.scheduledAt < from)
    )
      continue;
    while (index >= 0 && Date.parse(publications[index].at) > +at) {
      const row = publications[index--];
      if (row.status === 'PUBLISHED' || Date.parse(row.at) > now)
        upcoming.set(row.channelId, row);
    }
    const next = upcoming.get(channelId);
    const topMinutes = ad.topDurationMinutesSnapshot;
    const sync = coverage.get(channelId);
    const overdue = !published && +at <= now;
    const covered = next ? Date.parse(next.at) : Infinity;
    const promisedUntil =
      topMinutes == null ? Infinity : +at + topMinutes * 60000;
    const observedThrough = Math.min(now, covered, promisedUntil);
    const synced =
      sync &&
      sync.to > 0 &&
      sync.from <= at &&
      (!published || sync.to >= observedThrough);
    const planned = ad.isPermanentSnapshot
      ? null
      : (post?.deleteAt ??
        ad.plannedDeleteAt ??
        calculateAdPlacementDeleteAt({ ...ad, publishedAt: published }));
    const end = ad.deletedAt ?? planned;
    const feedHours = ad.feedDurationHoursSnapshot;
    const feedShort =
      end &&
      (ad.isPermanentSnapshot ||
        (feedHours != null &&
          +end - +at + DELIVERY_TOLERANCE_MS < feedHours * 3600000));
    const until = Math.min(covered, ad.deletedAt?.getTime() ?? Infinity);
    const elapsed = Math.max(0, until - +at);
    const topShort =
      topMinutes != null &&
      elapsed + DELIVERY_TOLERANCE_MS < topMinutes * 60000;
    // Our post and the next one known to us are enough to count the time on top (#227).
    const duration =
      !overdue && Number.isFinite(elapsed) ? elapsed / 60000 : null;
    const actual =
      published && (until < covered || next?.status === 'PUBLISHED');
    let reason: TelegramDashboardCalendar['placements'][number]['reason'] =
      null;
    if (overdue) reason = 'UNPUBLISHED';
    else if (topShort) reason = 'TOP_SHORT';
    else if (feedShort) reason = 'FEED_SHORT';
    else if (!synced) reason = 'UNSYNCED';
    else if (topMinutes == null) reason = 'NO_FORMAT';
    else if (duration == null) reason = 'NO_NEXT_POST';
    const violation =
      reason === 'TOP_SHORT' || reason === 'FEED_SHORT'
        ? true
        : reason
          ? null
          : false;
    placements.push({
      id: ad.id,
      title,
      paid: isSalePaid(ad.sale),
      leads:
        ad.sale.dealKind === 'LEADS'
          ? {
              count: ad.sale.leadCount,
              unitPrice: ad.sale.leadUnitPrice?.toString() ?? null,
              currency: ad.sale.settlementCurrency,
              channel: advertised.get(ad.id)?.join(', ') ?? null,
            }
          : null,
      price: ad.agreedPrice.toFixed(2),
      currency: ad.currency,
      partner: presentPartner(
        ad.sale.advertiser,
        ad.sale.advertiserTelegram,
      ) ?? { name: title, username: null, photoUrl: null },
      expectedViews: ad.expectedViews == null ? null : Number(ad.expectedViews),
      hasPost: Boolean(ad.managedPostId ?? ad.telegramPostId ?? published),
      adSaleId: ad.telegramAdSaleId,
      channelId,
      scheduledAt: ad.scheduledAt.toISOString(),
      publishedAt: published?.toISOString() ?? null,
      topMinutes,
      feedHours,
      permanent: ad.isPermanentSnapshot,
      plannedDeleteAt: planned?.toISOString() ?? null,
      deletedAt: ad.deletedAt?.toISOString() ?? null,
      actualTopMinutes: actual ? duration : null,
      projectedTopMinutes: actual ? null : duration,
      violation,
      reason,
      // The very post the minutes were counted to, not one the reader would have to guess.
      coveredBy:
        reason === 'TOP_SHORT' && next && until === covered && canSee(next.kind)
          ? {
              at: next.at,
              kind: next.kind,
              title: next.title,
              status: next.status,
            }
          : null,
    });
  }
  return {
    adSlotsByChannel,
    placements: placements.reverse(),
    advertisedChannels,
    ...(compositionRows.length <= limit &&
      canReadSales && {
        dealCompositions: [...compositions].map(([adSaleId, channelIds]) => ({
          adSaleId,
          channelIds: [...channelIds].sort(),
          ...(assignments.has(adSaleId) && {
            networkAssignments: [...assignments.get(adSaleId)!.values()],
          }),
        })),
      }),
    carriedTops,
    publications: publications.filter(
      (p) =>
        canSee(p.kind) && Date.parse(p.at) >= +from && Date.parse(p.at) < +to,
    ),
  };
}
