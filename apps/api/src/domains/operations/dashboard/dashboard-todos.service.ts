import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { DashboardTodo, DashboardTodos } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  utcDateKey,
  zonedDateTimeToUtc,
} from '../../telegram/telegram-ad-sales/domain/timezone';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { dashboardReadAccess } from './dashboard-surface';

const LIMIT = 100;
type Unpaid = {
  id: string;
  title: string;
  leads: boolean;
  currency: string;
  agreed: Prisma.Decimal;
  paid: Prisma.Decimal;
  at: Date | null;
  total: number;
};
type SaleWithoutPost = {
  id: string;
  title: string;
  placements: number;
  at: Date;
  total: number;
};
type PlanWithoutPost = {
  id: string;
  title: string;
  undated: boolean;
  scheduledAt: Date;
  total: number;
};
/** `items` stop at the limit, `total` counts all of them. */
type Counted = { items: DashboardTodo[]; total: number };
const none: Counted = { items: [], total: 0 };
type Content = { text?: unknown; imageUrls?: unknown; mediaItems?: unknown };

const record = (value: unknown) =>
  (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
const text = (value: unknown) =>
  typeof value === 'string' ? value.trim() : '';
const filled = (value: unknown) => Array.isArray(value) && value.length > 0;
const hasContent = (post: Content) =>
  Boolean(text(post.text)) || filled(post.imageUrls) || filled(post.mediaItems);

/**
 * "To do" of the Today screen: debts, ads whose post is to be added later, VPs without a post, bot posts
 * without a channel. Any other deal without a post is not here: that is a choice, its post goes out
 * through another service.
 */
@Injectable()
export class DashboardTodosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  async todos(userId: string): Promise<DashboardTodos> {
    const context = await this.authorization.require(userId, 'dashboard.view');
    const { workspaceId } = context;
    const access = dashboardReadAccess(
      context.featureIds,
      context.permissionKeys,
      context.isOwner,
    );
    const now = new Date();
    const { timezone } = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: { timezone: true },
    });
    const today = zonedDateTimeToUtc(
      utcDateKey(now, timezone),
      '00:00',
      timezone,
    );
    const [unpaid, ads, promotions, botPosts] = await Promise.all([
      access.sales ? this.unpaid(workspaceId, now) : ([] as Unpaid[]),
      access.sales
        ? this.salesWithoutPost(workspaceId, today)
        : ([] as SaleWithoutPost[]),
      access.traffic ? this.promotionsWithoutPost(workspaceId, today) : none,
      this.botPosts(workspaceId, userId, now),
    ]);
    const debts = unpaid.map(
      (sale): DashboardTodo => ({
        kind: 'UNPAID',
        saleId: sale.id,
        title: sale.title,
        leads: sale.leads,
        amount: sale.agreed.gt(0)
          ? sale.agreed.sub(sale.paid).toString()
          : null,
        currency: sale.currency,
        partlyPaid: sale.paid.gt(0),
        at: sale.at?.toISOString() ?? null,
      }),
    );
    const adsWithoutPost = ads.map(
      (sale): DashboardTodo => ({
        kind: 'AD_WITHOUT_POST',
        saleId: sale.id,
        title: sale.title,
        placements: sale.placements,
        at: sale.at.toISOString(),
      }),
    );
    const items = [
      ...debts,
      ...adsWithoutPost,
      ...promotions.items,
      ...botPosts,
    ];
    return {
      items,
      total:
        (unpaid[0]?.total ?? 0) +
        (ads[0]?.total ?? 0) +
        promotions.total +
        botPosts.length,
    };
  }

  /**
   * The rule of the deal card: one recorded payment settles a deal, whatever the agreed price was.
   * Only a deal paid per request is paid in parts. A free deal is not a debt. The nearest dates come first.
   */
  private unpaid(workspaceId: string, now: Date) {
    return this.prisma.$queryRaw<Unpaid[]>`
      SELECT s.id, COALESCE(NULLIF(s.title, ''), s."advertiserName") AS title,
        s."dealKind" = 'LEADS' AS leads, s."settlementCurrency" AS currency,
        COALESCE(s."externalAgreedAmount", place.agreed, 0) AS agreed, pay.paid, place.at,
        (COUNT(*) OVER ())::int AS total
      FROM "TelegramAdSale" s
      CROSS JOIN LATERAL (
        SELECT SUM(p."agreedPrice") AS agreed,
          MIN(p."scheduledAt") FILTER (WHERE p.status NOT IN ('CANCELLED', 'MISSED')) AS at
        FROM "TelegramAdSalePlacement" p WHERE p."telegramAdSaleId" = s.id
      ) place
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(m.amount), 0) AS paid
        FROM "TelegramAdSalePayment" m WHERE m."telegramAdSaleId" = s.id AND m.status = 'ACTIVE'
      ) pay
      WHERE s."workspaceId" = ${workspaceId} AND s.status NOT IN ('DRAFT', 'CANCELLED')
        AND NOT s."financeSkipped" AND (place.at IS NOT NULL OR s."externalAgreedAmount" IS NOT NULL)
        AND (pay.paid = 0 OR (s."dealKind" = 'LEADS'
          AND ROUND(pay.paid, 2) < ROUND(COALESCE(s."externalAgreedAmount", place.agreed, 0), 2)))
      ORDER BY ABS(EXTRACT(EPOCH FROM COALESCE(place.at, s."createdAt") - ${now.toISOString()}::timestamp)), s.id
      LIMIT ${LIMIT}`;
  }

  /** Only where "add the post later" was chosen by hand: an unmarked placement and "no post" never remind. */
  private salesWithoutPost(workspaceId: string, today: Date) {
    return this.prisma.$queryRaw<SaleWithoutPost[]>`
      SELECT s.id, COALESCE(NULLIF(s.title, ''), s."advertiserName") AS title,
        COUNT(*)::int AS placements, MIN(p."scheduledAt") AS at, (COUNT(*) OVER ())::int AS total
      FROM "TelegramAdSalePlacement" p
      JOIN "TelegramAdSale" s ON s.id = p."telegramAdSaleId"
      WHERE p."workspaceId" = ${workspaceId} AND p."postPlan" = 'LATER'
        AND p."managedPostId" IS NULL AND p."telegramPostId" IS NULL AND p."publishedAt" IS NULL
        AND p.status IN ('DRAFT', 'RESERVED', 'SCHEDULED') AND s.status NOT IN ('DRAFT', 'CANCELLED')
        AND p."scheduledAt" >= ${today.toISOString()}::timestamp
      GROUP BY s.id
      ORDER BY at, s.id
      LIMIT ${LIMIT}`;
  }

  /** A promotion is scheduled with its post, so only saved drafts and empty folders can lack one. */
  private async promotionsWithoutPost(
    workspaceId: string,
    today: Date,
  ): Promise<Counted> {
    const where = {
      workspaceId,
      status: { in: ['DRAFT', 'SCHEDULED'] },
      startsAt: { gte: today },
      posts: { none: {} },
    } satisfies Prisma.MutualPromotionFolderWhereInput;
    const [plans, folders] = await Promise.all([
      this.plansWithoutPost(workspaceId, today),
      this.prisma.mutualPromotionFolder.findMany({
        where,
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        take: LIMIT,
        select: { id: true, title: true, startsAt: true },
      }),
    ]);
    const folderTotal =
      folders.length < LIMIT
        ? folders.length
        : await this.prisma.mutualPromotionFolder.count({ where });
    const items = [
      ...plans.map(
        (plan): DashboardTodo => ({
          kind: 'VP_WITHOUT_POST',
          id: plan.id,
          folder: false,
          title: plan.title,
          at: plan.undated ? null : plan.scheduledAt.toISOString(),
        }),
      ),
      ...folders.map(
        (folder): DashboardTodo => ({
          kind: 'VP_WITHOUT_POST',
          id: folder.id,
          folder: true,
          title: folder.title,
          at: folder.startsAt.toISOString(),
        }),
      ),
    ];
    return { items, total: (plans[0]?.total ?? 0) + folderTotal };
  }

  /**
   * Filtered before the limit, so drafts with a post never push out the empty ones.
   * A draft without a chosen date only stores a placeholder in "scheduledAt" and never expires.
   * An own-channels draft publishes its first target's promo unless the form is set to a custom post;
   * the promo counts only while PromosService.findOne would open it. Markup around nothing is not a text.
   */
  private plansWithoutPost(workspaceId: string, today: Date) {
    return this.prisma.$queryRaw<PlanWithoutPost[]>`
      SELECT p.id, p.title, p."scheduledAt", draft.undated,
        (COUNT(*) OVER ())::int AS total
      FROM "CrossPromotionPlan" p
      CROSS JOIN LATERAL (
        SELECT p."publicationPost" AS post, p."publicationPost"->'formDraft' AS form
      ) stored
      CROSS JOIN LATERAL (
        SELECT form IS NOT NULL AND COALESCE(form->>'date', '') = '' AS undated,
          CASE WHEN p.kind = 'OWN_CHANNELS' AND form IS NOT NULL
            AND COALESCE(form->>'outboundMode', 'PROMO') = 'PROMO'
          THEN EXISTS (
            SELECT 1 FROM "Promo" promo
            LEFT JOIN "TelegramChannel" channel ON channel.id = promo."telegramChannelId"
            WHERE promo.id = p.targets->0->>'promoId' AND promo."workspaceId" = p."workspaceId"
              AND (promo."telegramChannelId" IS NULL
                OR (channel."workspaceId" = p."workspaceId" AND channel."archivedAt" IS NULL))
          )
          ELSE regexp_replace(COALESCE(post->>'text', ''),
              '</?[a-z][^>]*>|&nbsp;|&#160;|[*]{2}|_{2}|[+]{2}|~{2}|[|]{2}', '', 'gi') ~ '[^[:space:]\u00a0\u200b\ufeff]'
            OR COALESCE(post->'imageUrls', '[]') NOT IN ('[]', 'null')
            OR COALESCE(post->'mediaItems', '[]') NOT IN ('[]', 'null')
          END AS "hasPost"
      ) draft
      WHERE p."workspaceId" = ${workspaceId} AND p.status = 'DRAFT'
        AND (draft.undated OR p."scheduledAt" >= ${today.toISOString()}::timestamp)
        AND NOT draft."hasPost"
      ORDER BY draft.undated, p."scheduledAt", p.id
      LIMIT ${LIMIT}`;
  }

  /** The member's own chat with the bot; the choice of a channel stays open there for a short time. */
  private async botPosts(workspaceId: string, userId: string, now: Date) {
    const rows = await this.prisma.telegramSystemBotWorkflow.findMany({
      where: {
        workspaceId,
        connection: { userId, enabled: true },
        kind: 'POST_IMPORT',
        status: 'ACTIVE',
        step: 'CHOOSE_CHANNEL',
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
      take: LIMIT,
      select: { id: true, payload: true },
    });
    return rows.flatMap((row): DashboardTodo[] => {
      const { content, existingPostId } = record(row.payload);
      const post = record(content);
      return !existingPostId && hasContent(post)
        ? [
            {
              kind: 'BOT_POST',
              id: row.id,
              text: text(post.plainText ?? post.text).slice(0, 120),
            },
          ]
        : [];
    });
  }
}
