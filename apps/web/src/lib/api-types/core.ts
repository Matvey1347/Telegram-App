import type {
  BulkActionResult,
  BulkActionResultItem,
  DisplayMoney,
  PaginatedResponse,
  PaginationMeta,
  StructuredApiError,
  SyncOperationResult,
  TelegramChannelAccessMode,
  EditorShortcutPreferences,
  EffectiveWorkspaceAccess,
  ResolvedEmoji,
  WorkspaceMemberRoleSummary,
} from "@telegram-system/shared";

export type {
  BulkActionResult,
  BulkActionResultItem,
  PaginatedResponse,
  PaginationMeta,
  StructuredApiError,
  SyncOperationResult,
  TelegramChannelAccessMode,
  EditorShortcutPreferences,
  ResolvedEmoji,
};

export type WorkspaceRole = "owner" | "admin" | "MEDIA_BUYER" | "member";
export type PaginationParams = {
  page?: number;
  pageSize?: number;
};
export type CurrencyDisplayMode = "code" | "symbol";
export type IconType = "emoji" | "image";
export type Icon = {
  id: string;
  workspaceId?: string | null;
  type: IconType;
  name: string;
  emoji?: string | null;
  imageUrl?: string | null;
  createdByUserId?: string | null;
  createdAt?: string;
  updatedAt?: string;
};
export type WorkspaceInfo = {
  id: string;
  name: string;
  timezone?: string;
  role: WorkspaceRole;
  memberCount?: number;
  primaryCurrency?: Currency;
  secondaryCurrency?: Currency;
  tertiaryCurrency?: Currency;
  currencyDisplayMode?: CurrencyDisplayMode;
  avatarIcon?: Icon | null;
  avatarPresentation?: ResolvedEmoji | null;
  access?: EffectiveWorkspaceAccess;
};
export type User = {
  id: string;
  email: string;
  name: string;
  createdAt?: string;
  editorShortcuts?: EditorShortcutPreferences;
  locale?: "en" | "ru";
};
export type AuthResponse = {
  accessToken: string;
  user: User;
  workspace: WorkspaceInfo;
};
export type MeResponse = { user: User; workspace: WorkspaceInfo };
export type TelegramAccountCapabilitySummary = {
  isPremium: boolean;
  captionLengthMax: number;
  messageLengthMax: number;
  maxUploadFileSizeMb: number;
  supportsCustomEmoji: boolean;
  checkedAt: string;
  limitsSource: "telegram_config" | "fallback";
};
export type AccountMe = {
  id: string;
  workspaceMemberId: string;
  email: string;
  name: string;
  editorShortcuts?: EditorShortcutPreferences;
  locale?: "en" | "ru";
  createdAt: string;
  avatarIconId?: string | null;
  avatarIcon?: Icon | null;
  avatarPresentation?: ResolvedEmoji | null;
  telegramUsername?: string | null;
  assignedTelegramUserAccounts?: Array<{
    id: string;
    label: string;
    telegramUserId?: string | null;
    username?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    photoUrl?: string | null;
    status:
      | "pending"
      | "needs_code"
      | "needs_password"
      | "connected"
      | "error"
      | "disabled";
    capabilities?: TelegramAccountCapabilitySummary | null;
  }>;
  workspace: WorkspaceInfo;
};
export type WorkspaceMemberSelectOption = {
  id: string;
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  avatarIconId?: string | null;
  avatarIcon?: Icon | null;
  avatarPresentation?: ResolvedEmoji | null;
  user: User;
  isCurrentUser: boolean;
};
export type MemberSummary = {
  id: string;
  role?: WorkspaceRole;
  telegramUsername?: string | null;
  avatarIconId?: string | null;
  avatarPresentation?: ResolvedEmoji | null;
  user: Pick<User, "id" | "name">;
};
export type WorkspaceMember = {
  id: string;
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  roleDefinitionId?: string | null;
  roleDefinition?: WorkspaceMemberRoleSummary | null;
  isHidden?: boolean;
  avatarIconId?: string | null;
  avatarIcon?: Icon | null;
  avatarPresentation?: ResolvedEmoji | null;
  telegramUsername?: string | null;
  createdAt: string;
  user: User;
  isCurrentUser: boolean;
  assignedTelegramUserAccounts?: Array<{
    id: string;
    label: string;
    telegramUserId?: string | null;
    username?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    photoUrl?: string | null;
    status:
      | "pending"
      | "needs_code"
      | "needs_password"
      | "connected"
      | "error"
      | "disabled";
  }>;
  investmentSummary?: {
    isInvestor: boolean;
    totalInvestedPrimary: number;
    displayCurrency?: Currency | null;
    totalInvestedDisplay?: number | null;
    investmentSharePercent: number;
    investmentsCount: number;
  };
  temporaryPassword?: string;
};
/** All-time capital of one visible member, in the workspace's primary currency. */
export type WorkspaceInvestorSummary = {
  member: { id: string; user: Pick<User, "id" | "name" | "email"> };
  totalInvestedPrimary: number;
};
export type MemberFinanceSummary = {
  memberId: string;
  primaryCurrency: Currency;
  commissionEarned: number;
  commissionSettled: number;
  commissionPayable: number;
  displayMoney?: {
    commissionEarned: DisplayMoney;
    commissionPayable: DisplayMoney;
    principal: DisplayMoney;
    investorEarnings: DisplayMoney;
    investedTotal: DisplayMoney;
  };
  investments: {
    external: number;
    salary: number;
    investorEarnings: number;
    principal: number;
    total: number;
  };
};
export type MemberFinanceDetails = MemberFinanceSummary & {
  member: { id: string; name: string; email: string; avatarPresentation?: ResolvedEmoji | null };
  timeline: Array<{
    id: string;
    type: string;
    date: string;
    amount: number;
    displayAmount?: DisplayMoney;
    title?: string | null;
  }>;
};
export type AssignedMember = WorkspaceMember;
export type EntityAssignment = {
  assignedMemberId?: string | null;
  assignedMember?: AssignedMember | null;
  createdByUserId?: string | null;
  createdByUser?: Pick<User, "id" | "email" | "name"> | null;
};
export type GlobalSearchResult = {
  id: string;
  type: string;
  label: string;
  title: string;
  subtitle?: string | null;
  href: string;
  iconUrl?: string | null;
  iconEmoji?: string | null;
};
export type Currency = string;
