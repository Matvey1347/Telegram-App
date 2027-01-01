import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  Prisma,
  TelegramCrmContactStage,
  TelegramCrmConversationState,
} from '@prisma/client';
import type {
  CrmContactDetail,
  CrmChatContactContext,
  CrmContactsListResult,
  CrmTagSummary,
  CrmUnreadSummary,
  ResolvedEmoji,
} from '@telegram-system/shared';
import {
  createPaginatedResponse,
  normalizePagination,
} from '../../../common/pagination/pagination.utils';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  CRM_OPEN_TASK_STATUSES,
  type ContactListRow,
  crmChatContactContextSelect,
  crmContactDetailSelect,
  crmContactListSelect,
  mapCrmContactDetail,
  mapCrmChatContactContext,
  mapCrmContactListItem,
} from './telegram-crm-contact-read-model';
import { CrmContactsQueryDto } from './telegram-crm.dto';
import {
  loadCrmActiveDealTotals,
  loadCrmContactPaymentSummary,
} from './telegram-crm-contact-deal-amounts';
import { loadCrmReadNoReplyPage } from './telegram-crm-follow-up-read';
import {
  isUnassignedCrmContact,
  loadCrmContactSalesSummaries,
} from './telegram-crm-contact-sales-summary';
import { loadCrmReplySummaries } from './telegram-crm-reply-summary';
import {
  CRM_VISIBLE_TAG_WHERE,
  crmTagSelect,
  mapCrmTag,
  TelegramCrmSystemTagsService,
} from './telegram-crm-system-tags.service';
import {
  iconToResolvedEmoji,
  type ResolvedEmojiIconSource,
} from '../../../common/icons/resolved-emoji';

@Injectable()
export class TelegramCrmContactReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    @Optional() private readonly systemTags?: TelegramCrmSystemTagsService,
    @Optional() private readonly currencyConversion?: CurrencyConversionService,
  ) {}

  async list(
    userId: string,
    query: CrmContactsQueryDto,
  ): Promise<CrmContactsListResult> {
    const access = await this.authorization.require(userId, 'adSales.crm.view');
    const ownership = await this.authorization.scope(
      userId,
      'adSales.crm.viewOwn',
      'adSales.crm.viewAny',
    );
    const pagination = normalizePagination(query);
    const readNoReplyPage =
      query.followUpView === 'READ_NO_REPLY'
        ? await loadCrmReadNoReplyPage(
            this.prisma,
            access.workspaceId,
            ownership,
            query,
            pagination,
            this.dueFilter(query),
          )
        : null;
    const baseWhere = this.contactWhere(
      access.workspaceId,
      ownership,
      query,
    );
    let rows: ContactListRow[];
    let totalItems: number;
    if (readNoReplyPage) {
      rows = readNoReplyPage.ids.length
        ? await this.prisma.telegramAdvertiser.findMany({
            where: { ...baseWhere, id: { in: readNoReplyPage.ids } },
            select: crmContactListSelect,
          })
        : [];
      const order = new Map(
        readNoReplyPage.ids.map((id, index) => [id, index]),
      );
      rows.sort(
        (left, right) =>
          (order.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
          (order.get(right.id) ?? Number.MAX_SAFE_INTEGER),
      );
      totalItems = readNoReplyPage.totalItems;
    } else {
      [rows, totalItems] = await this.prisma.$transaction([
        this.prisma.telegramAdvertiser.findMany({
          where: baseWhere,
          select: crmContactListSelect,
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          skip: pagination.skip,
          take: pagination.take,
        }),
        this.prisma.telegramAdvertiser.count({ where: baseWhere }),
      ]);
    }
    const facetWhere = this.contactWhere(
      access.workspaceId,
      ownership,
      {
        ...query,
        search: undefined,
        tagIds: undefined,
        segment: undefined,
      },
    );
    const crossPromotionIconIds = [
      ...new Set(
        rows.flatMap((row) =>
          (row.crossPromotionPlans ?? []).flatMap((plan) => {
            const post = plan.publicationPost;
            const iconId =
              post && typeof post === 'object' && !Array.isArray(post)
                ? (post as { iconId?: unknown }).iconId
                : null;
            return typeof iconId === 'string' && iconId.trim() ? [iconId] : [];
          }),
        ),
      ),
    ];
    const [
      dealTotals,
      salesSummaries,
      replySummaries,
      availableTags,
      icons,
      tagged,
      untagged,
    ] = await Promise.all([
      loadCrmActiveDealTotals(
        this.prisma,
        access.workspaceId,
        rows.flatMap((row) => row.sales.slice(0, 1)),
      ),
      loadCrmContactSalesSummaries(
        this.prisma,
        access.workspaceId,
        rows
          .filter(
            (row) =>
              row.totalSalesCount > 0 ||
              row._count.sales > 0 ||
              Boolean(row.telegramUsername) ||
              isUnassignedCrmContact(row),
          )
          .map((row) => ({
            id: row.id,
            displayName: row.displayName,
            companyName: row.companyName,
            telegramUsername: row.telegramUsername,
          })),
        query.displayCurrency && this.currencyConversion
          ? { target: query.displayCurrency, conversion: this.currencyConversion }
          : undefined,
      ),
      loadCrmReplySummaries(this.prisma, access.workspaceId, rows),
      this.listTagFacets(access.workspaceId, facetWhere),
      crossPromotionIconIds.length
        ? this.prisma.icon.findMany({
            where: {
              id: { in: crossPromotionIconIds },
              OR: [{ workspaceId: access.workspaceId }, { workspaceId: null }],
            },
            select: {
              id: true,
              type: true,
              name: true,
              emoji: true,
              imageUrl: true,
            },
          })
        : Promise.resolve([]),
      this.prisma.telegramAdvertiser.count({
        where: { ...facetWhere, tags: { some: { tag: CRM_VISIBLE_TAG_WHERE } } },
      }),
      this.prisma.telegramAdvertiser.count({
        where: { ...facetWhere, tags: { none: { tag: CRM_VISIBLE_TAG_WHERE } } },
      }),
    ]);
    const iconById = new Map<string, ResolvedEmoji>();
    for (const icon of icons) {
      const presentation = iconToResolvedEmoji(icon);
      if (presentation) iconById.set(icon.id, presentation);
    }
    return {
      ...createPaginatedResponse(
        rows.map((row) =>
          mapCrmContactListItem(
            row,
            dealTotals,
            salesSummaries,
            replySummaries,
            iconById,
          ),
        ),
        totalItems,
        pagination,
      ),
      availableTags,
      counts: { tagged, untagged },
    };
  }

  async listTags(userId: string): Promise<CrmTagSummary[]> {
    const access = await this.authorization.require(userId, 'adSales.crm.view');
    const load = () => this.prisma.telegramAdvertiserTag.findMany({
      where: { workspaceId: access.workspaceId, ...CRM_VISIBLE_TAG_WHERE },
      orderBy: [{ position: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      select: crmTagSelect,
    });
    let rows = await load();
    if (await this.systemTags?.ensureLocalContactTags(access.workspaceId, rows)) rows = await load();
    return rows.map((tag) => mapCrmTag(tag));
  }

  async get(userId: string, contactId: string): Promise<CrmContactDetail> {
    const access = await this.authorization.require(userId, 'adSales.crm.view');
    const ownership = await this.authorization.scope(
      userId,
      'adSales.crm.viewOwn',
      'adSales.crm.viewAny',
    );
    const row = await this.prisma.telegramAdvertiser.findFirst({
      where: {
        id: contactId,
        workspaceId: access.workspaceId,
        ...('assignedMemberId' in ownership
          ? { ownerMemberId: ownership.assignedMemberId }
          : {}),
      },
      select: crmContactDetailSelect,
    });
    if (!row) throw new NotFoundException('CRM Contact not found');
    const [editOwnSales, editAnySales] = await Promise.all([
      this.authorization.can(userId, 'adSales.sales.editOwn'),
      this.authorization.can(userId, 'adSales.sales.editAny'),
    ]);
    const [paymentSummary, dealCount, unread, scheduled] = await Promise.all([
      loadCrmContactPaymentSummary(this.prisma, access.workspaceId, contactId),
      this.prisma.telegramAdSale.count({
        where: {
          workspaceId: access.workspaceId,
          advertiserId: contactId,
          ...(editOwnSales && !editAnySales
            ? { assignedMemberId: access.memberId }
            : {}),
        },
      }),
      this.prisma.telegramCrmConversation.aggregate({
        where: {
          workspaceId: access.workspaceId,
          contactId,
          state: TelegramCrmConversationState.ACTIVE,
        },
        _sum: { unreadCount: true },
      }),
      this.prisma.telegramCrmConversation.count({
        where: {
          workspaceId: access.workspaceId,
          contactId,
          scheduledTelegramMessageIds: { isEmpty: false },
        },
      }),
    ]);
    return mapCrmContactDetail(
      row,
      paymentSummary,
      dealCount,
      unread._sum.unreadCount ?? 0,
      scheduled > 0,
    );
  }

  async getChatContext(
    userId: string,
    contactId: string,
  ): Promise<CrmChatContactContext> {
    const access = await this.authorization.require(userId, 'adSales.crm.view');
    const ownership = await this.authorization.scope(
      userId,
      'adSales.crm.viewOwn',
      'adSales.crm.viewAny',
    );
    const row = await this.prisma.telegramAdvertiser.findFirst({
      where: {
        id: contactId,
        workspaceId: access.workspaceId,
        ...('assignedMemberId' in ownership
          ? { ownerMemberId: ownership.assignedMemberId }
          : {}),
      },
      select: crmChatContactContextSelect,
    });
    if (!row) throw new NotFoundException('CRM Contact not found');
    return mapCrmChatContactContext(row);
  }

  async unread(userId: string): Promise<CrmUnreadSummary> {
    const access = await this.authorization.require(userId, 'adSales.crm.view');
    const ownership = await this.authorization.scope(
      userId,
      'adSales.crm.viewOwn',
      'adSales.crm.viewAny',
    );
    const contacts = await this.prisma.telegramCrmConversation.aggregate({
      where: {
        workspaceId: access.workspaceId,
        state: TelegramCrmConversationState.ACTIVE,
        contactId: { not: null },
        ...('assignedMemberId' in ownership
          ? { contact: { ownerMemberId: ownership.assignedMemberId } }
          : {}),
      },
      _sum: { unreadCount: true },
    });
    const inbox =
      'assignedMemberId' in ownership
        ? 0
        : ((
            await this.prisma.telegramCrmConversation.aggregate({
              where: {
                workspaceId: access.workspaceId,
                state: TelegramCrmConversationState.ACTIVE,
                contactId: null,
              },
              _sum: { unreadCount: true },
            })
          )._sum.unreadCount ?? 0);
    const contactUnread = contacts._sum.unreadCount ?? 0;
    return { total: contactUnread + inbox, contacts: contactUnread, inbox };
  }

  private contactWhere(
    workspaceId: string,
    ownership: { assignedMemberId: string } | Record<string, never>,
    query: CrmContactsQueryDto,
  ): Prisma.TelegramAdvertiserWhereInput {
    const search = query.search?.trim();
    const due = this.dueFilter(query);
    const followUp = this.followUpFilter(query, due);
    return {
      workspaceId,
      ...('assignedMemberId' in ownership
        ? { ownerMemberId: ownership.assignedMemberId }
        : query.ownerMemberId
          ? { ownerMemberId: query.ownerMemberId }
          : {}),
      ...(query.stage ? { stage: query.stage } : {}),
      ...(query.archived === true
        ? { stage: TelegramCrmContactStage.ANOTHER }
        : query.archived === false
          ? { stage: { not: TelegramCrmContactStage.ANOTHER } }
          : {}),
      ...(due && query.followUpView !== 'TODAY'
        ? {
            tasks: {
              some: {
                status: { in: [...CRM_OPEN_TASK_STATUSES] },
                dueAt: due,
              },
            },
          }
        : {}),
      ...(followUp ? { AND: [followUp] } : {}),
      ...(search
        ? {
            OR: [
              { displayName: { contains: search, mode: 'insensitive' } },
              { companyName: { contains: search, mode: 'insensitive' } },
              {
                telegramUsername: {
                  contains: search.replace(/^@+/, ''),
                  mode: 'insensitive',
                },
              },
              { phone: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(query.tagIds?.length
        ? { tags: { some: { tagId: { in: query.tagIds } } } }
        : {}),
      ...(query.segment === 'TAGGED' ? { tags: { some: { tag: CRM_VISIBLE_TAG_WHERE } } } : {}),
      ...(query.segment === 'UNTAGGED' ? { tags: { none: { tag: CRM_VISIBLE_TAG_WHERE } } } : {}),
    };
  }

  private async listTagFacets(
    workspaceId: string,
    contactWhere: Prisma.TelegramAdvertiserWhereInput,
  ) {
    // Several internal read-only consumers provide a deliberately narrow
    // Prisma facade. Production Prisma always exposes this delegate.
    if (!this.prisma.telegramAdvertiserTag) return [];
    const rows = await this.prisma.telegramAdvertiserTag.findMany({
      where: {
        workspaceId,
        ...CRM_VISIBLE_TAG_WHERE,
        advertisers: { some: { advertiser: contactWhere } },
      },
      orderBy: [{ position: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      select: {
        ...crmTagSelect,
        _count: {
          select: { advertisers: { where: { advertiser: contactWhere } } },
        },
      },
    });
    return rows.map((row) => ({
      ...mapCrmTag(row),
      contactCount: row._count.advertisers,
    }));
  }

  private dueFilter(query: CrmContactsQueryDto): Prisma.DateTimeFilter | null {
    const from = query.dueFrom ? new Date(query.dueFrom) : null;
    const to = query.dueTo ? new Date(query.dueTo) : null;
    if (from && to && from > to) {
      throw new BadRequestException('dueFrom must not be later than dueTo');
    }
    if (!from && !to) return null;
    return { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
  }

  private followUpFilter(
    query: CrmContactsQueryDto,
    due: Prisma.DateTimeFilter | null,
  ): Prisma.TelegramAdvertiserWhereInput | null {
    if (!query.followUpView) return null;
    if (query.followUpView === 'TODAY') {
      const start = new Date();
      start.setUTCHours(0, 0, 0, 0);
      const end = new Date(start);
      end.setUTCDate(end.getUTCDate() + 1);
      return {
        tasks: {
          some: {
            status: { in: [...CRM_OPEN_TASK_STATUSES] },
            dueAt: due ?? { gte: start, lt: end },
          },
        },
      };
    }
    if (query.followUpView === 'WAITING_FOR_REPLY') {
      return { stage: TelegramCrmContactStage.LEAD };
    }
    const fields = this.prisma.telegramAdvertiser.fields;
    const wroteNoReply: Prisma.TelegramAdvertiserWhereInput = {
      lastOutboundAt: { not: null },
      OR: [
        { lastInboundAt: null },
        { lastOutboundAt: { gt: fields.lastInboundAt } },
      ],
    };
    if (query.followUpView === 'WROTE_NO_REPLY') return wroteNoReply;
    return wroteNoReply;
  }
}
