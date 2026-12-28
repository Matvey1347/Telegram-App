import {
  Prisma,
  TelegramAdPlacementStatus,
  TelegramAdSaleStatus,
} from '@prisma/client';
import type { CrmContact } from '@telegram-system/shared';
import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';

export const ACTIVE_DEAL_STATUSES = [
  TelegramAdSaleStatus.RESERVED,
  TelegramAdSaleStatus.CONFIRMED,
  TelegramAdSaleStatus.IN_PROGRESS,
] as const;

export const ACTIVE_DEAL_WHERE = {
  status: { in: [...ACTIVE_DEAL_STATUSES] },
  placements: {
    some: {
      deletedAt: null,
      status: {
        in: [
          TelegramAdPlacementStatus.DRAFT,
          TelegramAdPlacementStatus.RESERVED,
          TelegramAdPlacementStatus.SCHEDULED,
          TelegramAdPlacementStatus.PUBLISHED,
        ],
      },
    },
  },
} satisfies Prisma.TelegramAdSaleWhereInput;

export const crmContactSelect = {
  id: true,
  workspaceId: true,
  displayName: true,
  companyName: true,
  telegramUsername: true,
  telegramPhotoUrl: true,
  phone: true,
  email: true,
  website: true,
  description: true,
  source: true,
  stage: true,
  manualSalesStatus: true,
  salesStatusChangedAt: true,
  ownerMemberId: true,
  avatarIconId: true,
  avatarIcon: {
    select: { id: true, type: true, name: true, emoji: true, imageUrl: true },
  },
  lastContactAt: true,
  lastInboundAt: true,
  lastOutboundAt: true,
  lastPurchaseAt: true,
  nextContactAt: true,
  replyAlertMutedAt: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
  _count: {
    select: {
      sales: { where: ACTIVE_DEAL_WHERE },
    },
  },
} satisfies Prisma.TelegramAdvertiserSelect;

type ContactRow = Prisma.TelegramAdvertiserGetPayload<{
  select: typeof crmContactSelect;
}>;

export function mapCrmContact(row: ContactRow): CrmContact {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    displayName: row.displayName,
    companyName: row.companyName,
    telegramUsername: row.telegramUsername,
    photoUrl: row.telegramPhotoUrl,
    phone: row.phone,
    email: row.email,
    website: row.website,
    description: row.description,
    source: row.source,
    stage: row.stage,
    manualSalesStatus: row.manualSalesStatus ?? null,
    salesStatusChangedAt: row.salesStatusChangedAt?.toISOString() ?? null,
    ownerMemberId: row.ownerMemberId,
    avatarIconId: row.avatarIconId,
    avatarPresentation: iconToResolvedEmoji(row.avatarIcon),
    lastContactAt: row.lastContactAt?.toISOString() ?? null,
    lastInboundAt: row.lastInboundAt?.toISOString() ?? null,
    lastOutboundAt: row.lastOutboundAt?.toISOString() ?? null,
    lastPurchaseAt: row.lastPurchaseAt?.toISOString() ?? null,
    nextContactAt: row.nextContactAt?.toISOString() ?? null,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    activeDealCount: row._count.sales,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
