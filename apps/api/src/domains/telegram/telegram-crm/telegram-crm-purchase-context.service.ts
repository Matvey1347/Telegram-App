import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CrmPurchasesPage } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { soldAdSalesFormatName } from '../telegram-ad-sales/telegram-ad-sales-format-aliases';
import { settleSale } from '../telegram-ad-sales/domain/sale-settlement';
import { readDealAdvertisedChannels } from '../telegram-ad-sales/telegram-advertised-channel';
import { advertisedChannelScope } from '../telegram-ad-sales/telegram-advertised-channel-scope';
import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramCrmLegacyAuthorizationService } from './telegram-crm-legacy-authorization.service';
import {
  amountsFor,
  purchaseAmounts,
  purchaseSummary,
} from './telegram-crm-purchase-context-query';
import {
  decodeSalesContextCursor,
  encodeSalesContextCursor,
  salesContextLimit,
} from './telegram-crm-sales-context-cursor';

const purchaseSelect = {
  id: true,
  title: true,
  status: true,
  crmDealStage: true,
  dealKind: true,
  externalAgreedAmount: true,
  createdAt: true,
  settlementCurrency: true,
  placements: {
    orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
    take: 101,
    select: {
      id: true,
      status: true,
      scheduledAt: true,
      agreedPrice: true,
      currency: true,
      telegramChannel: { select: { id: true, title: true } },
      product: { select: { name: true, workspaceId: true } },
      topDurationMinutesSnapshot: true,
      feedDurationHoursSnapshot: true,
      isPermanentSnapshot: true,
      network: {
        select: {
          id: true,
          name: true,
          workspaceId: true,
          _count: { select: { channels: true } },
          icon: {
            select: {
              id: true,
              type: true,
              emoji: true,
              name: true,
              imageUrl: true,
              workspaceId: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.TelegramAdSaleSelect;

@Injectable()
export class TelegramCrmPurchaseContextService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly crmAuthorization: TelegramCrmLegacyAuthorizationService,
    private readonly currencyConversionService: CurrencyConversionService = new CurrencyConversionService(
      prisma,
    ),
  ) {}

  /** Five compact receipts, without lifetime aggregation or placement fan-out. */
  async forCopilot(userId: string, contactId: string) {
    const workspaceId = await this.crmAuthorization.requireReadContact(
      userId,
      contactId,
    );
    const access = await this.authorization.require(
      userId,
      'adSales.sales.view',
    );
    if (access.workspaceId !== workspaceId)
      throw new ForbiddenException('CRM and sales workspace contexts differ');
    const ownOnly =
      (await this.authorization.can(userId, 'adSales.sales.editOwn')) &&
      !(await this.authorization.can(userId, 'adSales.sales.editAny'));
    return this.prisma.telegramAdSale.findMany({
      where: {
        workspaceId,
        advertiserId: contactId,
        status: { notIn: ['DRAFT', 'CANCELLED'] },
        OR: [
          { status: 'COMPLETED' },
          {
            payments: {
              some: {
                workspaceId,
                status: { not: 'VOIDED' },
                amount: { gt: 0 },
              },
            },
          },
        ],
        ...(ownOnly ? { assignedMemberId: access.memberId } : {}),
      },
      select: {
        id: true,
        title: true,
        status: true,
        createdAt: true,
        settlementCurrency: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 5,
    });
  }

  async list(
    userId: string,
    contactId: string,
    query: {
      cursor?: string;
      limit?: number;
      displayCurrency?: string;
      view?: 'compact';
    },
  ): Promise<CrmPurchasesPage> {
    const workspaceId = await this.crmAuthorization.requireReadContact(
      userId,
      contactId,
    );
    const access = await this.authorization.require(
      userId,
      'adSales.sales.view',
    );
    // Match the existing Deals visibility rule, independently of CRM ownership.
    if (access.workspaceId !== workspaceId)
      throw new ForbiddenException('CRM and sales workspace contexts differ');
    const ownOnly =
      (await this.authorization.can(userId, 'adSales.sales.editOwn')) &&
      !(await this.authorization.can(userId, 'adSales.sales.editAny'));
    const scope = {
      workspaceId,
      contactId,
      ...(ownOnly ? { assignedMemberId: access.memberId } : {}),
    };
    const limit = salesContextLimit(query.limit);
    const cursor = decodeSalesContextCursor(query.cursor, 'purchases');
    const display =
      query.displayCurrency && query.view !== 'compact'
        ? {
            currency: query.displayCurrency,
            conversion: this.currencyConversionService,
          }
        : undefined;
    const result = await this.prisma.$transaction(
      async (tx) => {
        const rows = await tx.telegramAdSale.findMany({
          where: {
            workspaceId,
            advertiserId: contactId,
            ...(ownOnly ? { assignedMemberId: access.memberId } : {}),
            ...(cursor
              ? {
                  OR: [
                    { createdAt: { lt: new Date(cursor.createdAt!) } },
                    {
                      createdAt: new Date(cursor.createdAt!),
                      id: { lt: cursor.id },
                    },
                  ],
                }
              : {}),
          },
          select: {
            ...purchaseSelect,
            placements: {
              ...purchaseSelect.placements,
              where: { workspaceId, telegramChannel: { workspaceId } },
              select: {
                ...purchaseSelect.placements.select,
                network: {
                  select: {
                    ...purchaseSelect.placements.select.network.select,
                    _count: {
                      select: { channels: { where: { workspaceId } } },
                    },
                  },
                },
              },
            },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: limit + 1,
        });
        const page = rows.slice(0, limit);
        const [amounts, summary] = await Promise.all([
          purchaseAmounts(
            tx,
            scope,
            page.map((row) => row.id),
            display,
          ),
          cursor || query.view === 'compact'
            ? Promise.resolve(null)
            : purchaseSummary(tx, scope, display),
        ]);
        const channelIds = [...new Set(page.flatMap((row) => row.placements
          .filter((placement) => !placement.network && placement.status !== 'CANCELLED')
          .map((placement) => placement.telegramChannel.id)))];
        const networks = query.view === 'compact' && channelIds.length
          ? await tx.telegramChannelNetwork.findMany({
              where: { workspaceId, channels: { some: { workspaceId, telegramChannelId: { in: channelIds }, telegramChannel: { workspaceId } } } },
              select: { id: true, name: true, workspaceId: true, icon: { select: { id: true, type: true, emoji: true, name: true, imageUrl: true, workspaceId: true } }, channels: { where: { workspaceId, telegramChannel: { workspaceId } }, select: { telegramChannelId: true } } },
            })
          : [];
        const last = page.at(-1);
        return {
          summary,
          items: page.map((row) => {
            const activeIds = new Set(row.placements
              .filter((placement) => !placement.network && placement.status !== 'CANCELLED')
              .map((placement) => placement.telegramChannel.id));
            const candidates = networks.map((network) => ({
              network,
              matched: network.channels.filter((member) => activeIds.has(member.telegramChannelId)),
            })).filter(({ network, matched }) => matched.length >= 2 || (matched.length === 1 && network.channels.length === 1));
            const inferred = new Map<string, (typeof candidates)[number]['network']>();
            const exact = candidates.filter(({ network, matched }) =>
              matched.length === activeIds.size && matched.length === network.channels.length,
            );
            for (const candidate of candidates) {
              const ambiguous = exact.length === 1
                ? candidate.network.id !== exact[0].network.id
                : candidate.matched.some((member) => networks.some((other) =>
                    other.id !== candidate.network.id && other.channels.some((item) => item.telegramChannelId === member.telegramChannelId),
                  ));
              if (!ambiguous && row.placements.length <= 100) {
                for (const member of candidate.matched) inferred.set(member.telegramChannelId, candidate.network);
              }
            }
            const total = (kind: 'received' | 'agreed') =>
              amounts
                .filter(
                  (amount) => amount.saleId === row.id && amount.kind === kind,
                )
                .reduce(
                  (sum, amount) => sum.add(amount.nativeAmount ?? amount.amount),
                  new Prisma.Decimal(0),
                );
            const paid = total('received');
            const currencies = new Set(amounts
              .filter((amount) => amount.saleId === row.id && !new Prisma.Decimal(amount.nativeAmount ?? amount.amount).isZero())
              .map((amount) => amount.nativeCurrency ?? amount.currency));
            const cancelled = row.placements.filter((placement) => placement.status === 'CANCELLED');
            for (const placement of cancelled) {
              if (!placement.agreedPrice.isZero()) currencies.add(placement.currency.toUpperCase());
            }
            // Match the existing deal list's settlement calculation; the visible
            // agreed amounts still exclude cancelled placements.
            const settlementAgreed = cancelled.reduce(
              (sum, placement) => sum.add(placement.agreedPrice), total('agreed'),
            );
            if (row.externalAgreedAmount && !row.externalAgreedAmount.isZero()) currencies.add(row.settlementCurrency.toUpperCase());
            const paymentStatus = paid.isZero() || currencies.size <= 1
              ? settleSale({ dealKind: row.dealKind, paid, agreed: row.externalAgreedAmount ?? settlementAgreed }).status
              : null;
            return {
              id: row.id,
              title: row.title,
              status: row.status,
              dealStage: row.crmDealStage,
              dealKind: row.dealKind,
              paymentStatus,
              createdAt: row.createdAt.toISOString(),
              settlementCurrency: row.settlementCurrency,
              agreedByCurrency:
                query.view === 'compact' && row.externalAgreedAmount
                  ? [
                      {
                        currency: row.settlementCurrency,
                        amount: row.externalAgreedAmount.toString(),
                      },
                    ]
                  : amountsFor(amounts, 'agreed', row.id),
              receivedByCurrency: amountsFor(amounts, 'received', row.id),
              placements: row.placements.slice(0, 100).map((placement) => ({
                id: placement.id,
                channel: placement.telegramChannel,
                productName: soldAdSalesFormatName(
                  placement,
                  placement.product?.workspaceId === workspaceId
                    ? placement.product.name
                    : null,
                ),
                networkName:
                  placement.network?.workspaceId === workspaceId
                    ? placement.network.name
                    : null,
                network:
                  placement.network?.workspaceId === workspaceId
                    ? {
                        id: placement.network.id,
                        name: placement.network.name,
                        channelCount: placement.network._count?.channels ?? 0,
                        iconPresentation:
                          !placement.network.icon?.workspaceId ||
                          placement.network.icon.workspaceId === workspaceId
                            ? iconToResolvedEmoji(placement.network.icon)
                            : null,
                      }
                    : inferred.has(placement.telegramChannel.id) && placement.status !== 'CANCELLED'
                      ? (() => {
                          const network = inferred.get(placement.telegramChannel.id)!;
                          return {
                            id: network.id,
                            name: network.name,
                            channelCount: network.channels.length,
                            iconPresentation: !network.icon?.workspaceId || network.icon.workspaceId === workspaceId
                              ? iconToResolvedEmoji(network.icon) : null,
                          };
                        })()
                      : null,
                status: placement.status,
                agreedPrice: placement.agreedPrice.toFixed(),
                currency: placement.currency,
                scheduledAt: placement.scheduledAt.toISOString(),
              })),
              hasMorePlacements: row.placements.length > 100,
              historicalDataIncomplete:
                !row.placements.length ||
                row.placements.some(
                  (placement) =>
                    placement.product?.workspaceId !== workspaceId ||
                    placement.network?.workspaceId !== workspaceId,
                ),
            };
          }),
          hasMore: rows.length > limit,
          nextCursor:
            rows.length > limit && last
              ? encodeSalesContextCursor({
                  kind: 'purchases',
                  id: last.id,
                  createdAt: last.createdAt.toISOString(),
                })
              : null,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    if (query.view !== 'compact') return result;
    const advertisedScope = await advertisedChannelScope(
      this.authorization,
      userId,
    );
    if (!advertisedScope) return result;
    const channels = await readDealAdvertisedChannels(
      this.prisma,
      workspaceId,
      result.items.flatMap((item) =>
        item.placements.map((placement) => placement.id),
      ),
      {
        scope: advertisedScope,
        includeAllKinds: true,
        includeSelectedWithoutPost: true,
      },
    );
    return {
      ...result,
      items: result.items.map((item) => {
        const ids = new Set(item.placements.map((placement) => placement.id));
        return {
          ...item,
          advertisedChannels: channels.flatMap((channel) => {
            const placementIds = channel.placementIds.filter((id) => ids.has(id));
            return placementIds.length ? [{ ...channel, placementIds }] : [];
          }),
        };
      }),
    };
  }
}
