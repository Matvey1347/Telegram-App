import type { PaginatedResponse } from "../pagination";
import type { ResolvedEmoji } from "./resolved-emoji";
import type { TelegramAdSale } from "./telegram-ad-sales";
import type {
  TelegramAdvertiserStatus,
  TelegramAdvertiserLifecycleStage,
  TelegramAdvertiserContactType,
  TelegramAdvertiserActivityType,
  TelegramAdvertiserTaskType,
  TelegramAdvertiserTaskStatus,
  TelegramAdvertiserTaskPriority,
} from "./telegram-ad-sales-advertiser-enums";

export type TelegramAdvertiserContact = {
  instagram?: import("./crm-instagram-contacts").CrmInstagramMethod;
  id: string;
  workspaceId: string;
  advertiserId: string;
  type: TelegramAdvertiserContactType;
  value: string;
  normalizedValue: string;
  label: string | null;
  isPrimary: boolean;
  isVerified: boolean;
  createdAt: string;
  updatedAt: string;
};

export type TelegramAdvertiserActivity = {
  id: string;
  workspaceId: string;
  advertiserId: string;
  saleId: string | null;
  placementId: string | null;
  taskId: string | null;
  actorUserId: string | null;
  actorMemberId: string | null;
  type: TelegramAdvertiserActivityType;
  title: string;
  description: string | null;
  metadata: Record<string, unknown> | null;
  occurredAt: string;
  createdAt: string;
};

export type TelegramAdvertiserTask = {
  id: string;
  workspaceId: string;
  advertiserId: string;
  saleId: string | null;
  placementId: string | null;
  assignedMemberId: string;
  createdByUserId: string | null;
  type: TelegramAdvertiserTaskType;
  status: TelegramAdvertiserTaskStatus;
  priority: TelegramAdvertiserTaskPriority;
  title: string;
  description: string | null;
  dueAt: string;
  remindAt: string | null;
  completedAt: string | null;
  skippedAt: string | null;
  snoozedUntil: string | null;
  completionNote: string | null;
  automationRuleId: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
};

export type TelegramAdvertiser = {
  id: string;
  workspaceId: string;
  displayName: string;
  photoUrl?: string | null;
  /** A picture set by hand; it wins over the Telegram photo. */
  avatarPresentation?: ResolvedEmoji | null;
  companyName: string | null;
  telegramUsername: string | null;
  telegramUserId: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  description: string | null;
  source: string | null;
  status: TelegramAdvertiserStatus;
  lifecycleStage: TelegramAdvertiserLifecycleStage;
  ownerMemberId: string | null;
  createdByUserId: string | null;
  lastContactAt: string | null;
  lastPurchaseAt: string | null;
  nextContactAt: string | null;
  defaultFollowUpDays: number | null;
  preferredCurrency: string | null;
  preferredContactMethod: TelegramAdvertiserContactType | null;
  totalSalesCount: number;
  completedSalesCount: number;
  totalPlacementsCount: number;
  totalRevenueInPrimaryCurrency: string;
  averageOrderValueInPrimaryCurrency: string;
  firstPurchaseAt: string | null;
  repeatCustomerAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  contacts?: TelegramAdvertiserContact[];
  recentActivities?: TelegramAdvertiserActivity[];
  openTasks?: TelegramAdvertiserTask[];
  sales?: TelegramAdSale[];
};

/** Price per lead from the client's latest leads deal; both null when they have none. */
export type TelegramAdvertiserLeadPrice = {
  unitPrice: string | null;
  currency: string | null;
};

export type TelegramAdvertisersListResult =
  PaginatedResponse<TelegramAdvertiser>;
