export const I18N_NAMESPACES = [
  "common",
  "navigation",
  "auth",
  "account",
  "ad-sales/common",
  "telegram/posts/common",
  "telegram/posts/editor",
  "telegram/posts/groups",
  "telegram/posts/calendar",
  "telegram/posts/import",
  "telegram/system-bot",
  "notifications",
] as const;

export type I18nNamespace = (typeof I18N_NAMESPACES)[number];

export type TranslationParams = Readonly<
  Record<string, string | number | boolean | null>
>;

export const AUTH_ERROR_CODES = [
  "AUTH_EMAIL_ALREADY_EXISTS",
  "AUTH_INVALID_CREDENTIALS",
  "AUTH_RESET_TOKEN_INVALID",
  "AUTH_TOO_MANY_ATTEMPTS",
  "AUTH_SESSION_INVALID",
] as const;

export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number];

export const AUTH_ERROR_KEYS: Readonly<Record<AuthErrorCode, string>> = {
  AUTH_EMAIL_ALREADY_EXISTS: "auth.errors.emailAlreadyExists",
  AUTH_INVALID_CREDENTIALS: "auth.errors.invalidCredentials",
  AUTH_RESET_TOKEN_INVALID: "auth.errors.resetTokenInvalid",
  AUTH_TOO_MANY_ATTEMPTS: "auth.errors.tooManyAttempts",
  AUTH_SESSION_INVALID: "auth.errors.sessionInvalid",
};

export const ACCOUNT_ERROR_CODES = [
  "ACCOUNT_NAME_EMPTY",
  "ACCOUNT_EMAIL_ALREADY_EXISTS",
  "ACCOUNT_AVATAR_NOT_FOUND",
  "ACCOUNT_TELEGRAM_USERNAME_ASSIGNED",
  "ACCOUNT_TELEGRAM_ACCOUNTS_NOT_FOUND",
  "ACCOUNT_TELEGRAM_ACCOUNTS_ASSIGNED",
  "ACCOUNT_CURRENT_PASSWORD_INCORRECT",
] as const;

export type AccountErrorCode = (typeof ACCOUNT_ERROR_CODES)[number];

export const ACCOUNT_ERROR_KEYS: Readonly<Record<AccountErrorCode, string>> = {
  ACCOUNT_NAME_EMPTY: "account.errors.nameEmpty",
  ACCOUNT_EMAIL_ALREADY_EXISTS: "account.errors.emailAlreadyExists",
  ACCOUNT_AVATAR_NOT_FOUND: "account.errors.avatarNotFound",
  ACCOUNT_TELEGRAM_USERNAME_ASSIGNED: "account.errors.telegramUsernameAssigned",
  ACCOUNT_TELEGRAM_ACCOUNTS_NOT_FOUND:
    "account.errors.telegramAccountsNotFound",
  ACCOUNT_TELEGRAM_ACCOUNTS_ASSIGNED: "account.errors.telegramAccountsAssigned",
  ACCOUNT_CURRENT_PASSWORD_INCORRECT: "account.errors.currentPasswordIncorrect",
};

export const TELEGRAM_AD_SALE_STATUS_KEYS = {
  DRAFT: "adSales.status.draft",
  RESERVED: "adSales.status.reserved",
  CONFIRMED: "adSales.status.confirmed",
  IN_PROGRESS: "adSales.status.inProgress",
  COMPLETED: "adSales.status.completed",
  CANCELLED: "adSales.status.cancelled",
} as const satisfies Record<TelegramAdSaleStatus, string>;

export const TELEGRAM_AD_PLACEMENT_STATUS_KEYS = {
  DRAFT: "adSales.placementStatus.draft",
  RESERVED: "adSales.placementStatus.reserved",
  SCHEDULED: "adSales.placementStatus.scheduled",
  PUBLISHED: "adSales.placementStatus.published",
  COMPLETED: "adSales.placementStatus.completed",
  CANCELLED: "adSales.placementStatus.cancelled",
  MISSED: "adSales.placementStatus.missed",
} as const satisfies Record<TelegramAdPlacementStatus, string>;

export const TELEGRAM_AD_SALE_PAYMENT_STATUS_KEYS = {
  UNPAID: "adSales.status.unpaid",
  PARTIALLY_PAID: "adSales.status.partiallyPaid",
  PAID: "adSales.status.paid",
  OVERPAID: "adSales.status.overpaid",
} as const satisfies Record<TelegramAdSaleComputedPaymentStatus, string>;

export const TELEGRAM_MANAGED_POST_STATUS_KEYS = {
  DRAFT: "telegramPosts.status.draft",
  SCHEDULED: "telegramPosts.status.scheduled",
  PUBLISHING: "telegramPosts.status.publishing",
  PUBLISHED: "telegramPosts.status.published",
  FAILED: "telegramPosts.status.failed",
} as const;

export const TELEGRAM_POST_GROUP_SYSTEM_TITLE_KEYS = {
  TELEGRAM_IMPORTED: "telegramPosts.systemGroup.createdInTelegram",
  ADVERTISE: "telegramPosts.systemGroup.advertise",
  MUTUAL_PROMOTION: "telegramPosts.systemGroup.mutualPromotion",
  SYSTEM_BOT_POSTS: "telegramPosts.systemGroup.systemBotPosts",
} as const;

export const TELEGRAM_POSTS_ERROR_CODES = [
  "TELEGRAM_CHANNEL_NOT_FOUND",
  "TELEGRAM_CHANNEL_SYNC_FAILED",
  "TELEGRAM_CHANNEL_SYNC_NOTHING_SELECTED",
  "TELEGRAM_CHANNEL_SYNC_NO_CHANNELS",
  "TELEGRAM_CHANNEL_IMPORT_FAILED",
  "TELEGRAM_CHANNEL_IMPORT_NOT_FOUND",
  "TELEGRAM_ACCOUNT_NOT_CONNECTED",
  "LEAD_SOURCE_REFRESH_FAILED",
  "LEAD_REFRESH_NOTHING_TO_READ",
  "WORKSPACE_JOB_SUBJECT_BUSY",
  "CRM_WORKSPACE_CHANGED",
  "CRM_MAILING_NO_RECIPIENTS",
  "CRM_MAILING_LIMITED",
  "CRM_MAILING_REFUSED",
  "CRM_MAILING_UNCONFIRMED",
  "CRM_FOLLOW_UP_NO_LONGER_ELIGIBLE",
  "TELEGRAM_MANAGED_POST_NOT_FOUND",
  "TELEGRAM_POST_GROUP_NOT_FOUND",
  "TELEGRAM_POST_TITLE_REQUIRED",
  "TELEGRAM_POST_ASSIGNED_MEMBER_REQUIRED",
  "TELEGRAM_POST_CONTENT_REQUIRED",
  "TELEGRAM_POST_INVALID_SCHEDULE",
  "TELEGRAM_POST_SCHEDULE_IN_PAST",
  "TELEGRAM_POST_SCHEDULE_DUPLICATE",
  "TELEGRAM_POST_SCHEDULE_IN_PROGRESS",
  "TELEGRAM_POST_SEND_UNCONFIRMED",
  "TELEGRAM_POST_SEND_CHECKS_STOPPED",
  "TELEGRAM_POST_MISSING_UNPROVEN",
  "TELEGRAM_POST_RECOVERY_CHANGED",
  "TELEGRAM_POST_CHANGED_DURING_SCHEDULING",
  "TELEGRAM_PUBLICATION_SLOT_INVALID",
  "TELEGRAM_PUBLICATION_SLOT_OCCUPIED",
  "TELEGRAM_POST_INVALID_TIMEZONE",
  "TELEGRAM_POST_ALREADY_IN_TARGET_CHANNEL",
  "TELEGRAM_POST_GROUP_ALREADY_IN_TARGET_CHANNEL",
  "TELEGRAM_POST_PUBLISH_FAILED",
  "TELEGRAM_POST_IMAGE_UNAVAILABLE",
  "TELEGRAM_POST_IMPORT_ROW_INVALID",
  "TELEGRAM_POST_IMPORT_ROW_FAILED",
  "TELEGRAM_POST_IMPORT_DEPENDENCY_FAILED",
  "TELEGRAM_POST_NOT_EDITABLE",
  "TELEGRAM_POST_ACTION_FAILED",
  "TELEGRAM_POST_NOTHING_TO_DO",
  "TELEGRAM_POST_CHANGED_MEANWHILE",
  "TELEGRAM_POST_LINKED_BY_SCHEDULED",
  "TELEGRAM_POST_NOTHING_TO_RESCHEDULE",
  "TELEGRAM_POST_RETURNED_TO_DRAFT",
  "TELEGRAM_POST_NOT_SCHEDULED",
  "TELEGRAM_POST_BATCH_LIMIT_EXCEEDED",
  "TELEGRAM_POST_IMAGES_NOT_EDITABLE",
  "TELEGRAM_POST_MEDIA_NOT_REPLACEABLE",
  "TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE",
  "TELEGRAM_POST_OTHER_BOT_EDIT_REFUSED",
  "TELEGRAM_POST_OTHER_BOT_EDIT_PARTIAL",
  "TELEGRAM_POST_EDIT_REFUSED",
  "TELEGRAM_POST_EDIT_PARTIAL",
  "TELEGRAM_POST_TELEGRAM_REFERENCE_MISSING",
  "TELEGRAM_POST_PLANNER_RANGE_INVALID",
  "TELEGRAM_POST_PLANNER_NO_ASSIGNMENTS",
  "TELEGRAM_POST_PLANNER_FORMAT_NOT_FOUND",
  "TELEGRAM_POST_PLANNER_SLOT_NOT_FOUND",
  "TELEGRAM_POST_CALENDAR_RANGE_INVALID",
  "TELEGRAM_POST_CALENDAR_RANGE_TOO_LARGE",
  "TELEGRAM_POST_MANUAL_LINK_BLOCKED",
  "TELEGRAM_POST_LINK_INVALID",
  "TELEGRAM_POST_LINK_CHANNEL_MISMATCH",
  "TELEGRAM_POST_LINK_TAKEN",
  "TELEGRAM_POST_MEDIA_URL_INVALID",
  "TELEGRAM_POST_MEDIA_EMPTY",
  "TELEGRAM_POST_MEDIA_TOO_LARGE",
  "TELEGRAM_POST_MEDIA_INVALID",
  "TELEGRAM_POST_MEDIA_ALBUM_INVALID",
  "CROSS_PROMOTION_UNSENT_SLOT_CHANGE",
  "CROSS_PROMOTION_PLAN_NOT_FOUND",
  "CROSS_PROMOTION_PLAN_HELD",
  "CROSS_PROMOTION_REMOVAL_UNCONFIRMED",
  "CROSS_PROMOTION_PENDING_CLOSED",
  "CROSS_PROMOTION_PENDING_NOT_FOUND",
  "CROSS_PROMOTION_PLAN_CANCELLED",
  "CROSS_PROMOTION_PLAN_CHANGED",
  "CROSS_PROMOTION_PLAN_HOLD_UNAVAILABLE",
  "CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE",
  "CROSS_PROMOTION_PLAN_INVALID",
  "CROSS_PROMOTION_PLACEMENT_FAILED",
  "CROSS_PROMOTION_PLACEMENT_NEEDS_CHECK",
  "CROSS_PROMOTION_PLACEMENT_NOT_SCHEDULED",
  "CROSS_PROMOTION_SCHEDULE_FAILED",
  "CROSS_PROMOTION_CLEANUP_FAILED",
  "CROSS_PROMOTION_STREAM_RETIRED",
  "CROSS_PROMOTION_PUBLICATION_UPDATE_FAILED",
  "CROSS_PROMOTION_PUBLICATION_UPDATE_REFUSED",
  "CROSS_PROMOTION_PUBLICATION_UPDATE_SUPERSEDED",
  "AD_SALE_CHECKOUT_FAILED",
  "AD_SALE_CHECKOUT_POST_FAILED",
  "AD_SALE_CHECKOUT_SCHEDULE_FAILED",
  "AD_SALE_CHECKOUT_TIME_PASSED",
  "AD_SALE_CHECKOUT_PLACEMENT_GONE",
  "AD_SALE_CHECKOUT_NEEDS_CHECK",
  "AD_SALE_CANCEL_PUBLICATIONS_FAILED",
  "AD_SALE_CANCEL_PUBLICATIONS_PUBLISHED",
  "AD_SALE_EDIT_FAILED",
  "AD_SALE_EDIT_CHANGED",
  "AD_SALE_EDIT_TIME_PASSED",
  "AD_SALE_EDIT_NEEDS_CHECK",
] as const;

export type TelegramPostsErrorCode =
  (typeof TELEGRAM_POSTS_ERROR_CODES)[number];

export const TELEGRAM_POSTS_ERROR_KEYS: Readonly<
  Record<TelegramPostsErrorCode, string>
> = {
  TELEGRAM_CHANNEL_NOT_FOUND: "telegramPosts.errors.channelNotFound",
  TELEGRAM_CHANNEL_SYNC_FAILED: "telegramChannels.errors.syncFailed",
  TELEGRAM_CHANNEL_SYNC_NOTHING_SELECTED: "telegramChannels.errors.syncNothingSelected",
  TELEGRAM_CHANNEL_SYNC_NO_CHANNELS: "telegramChannels.errors.syncNoChannels",
  TELEGRAM_CHANNEL_IMPORT_FAILED: "telegramChannels.errors.importFailed",
  TELEGRAM_CHANNEL_IMPORT_NOT_FOUND: "telegramChannels.errors.importNotFound",
  TELEGRAM_ACCOUNT_NOT_CONNECTED: "telegramChannels.errors.accountNotConnected",
  LEAD_SOURCE_REFRESH_FAILED: "leadDiscovery.errors.sourceRefreshFailed",
  LEAD_REFRESH_NOTHING_TO_READ: "leadDiscovery.errors.nothingToRefresh",
  WORKSPACE_JOB_SUBJECT_BUSY: "workspaceJobs.errors.subjectBusy",
  CRM_WORKSPACE_CHANGED: "crmMailing.errors.workspaceChanged",
  CRM_MAILING_NO_RECIPIENTS: "crmMailing.errors.noRecipients",
  CRM_MAILING_LIMITED: "crmMailing.errors.limited",
  CRM_MAILING_REFUSED: "crmMailing.errors.refused",
  CRM_MAILING_UNCONFIRMED: "crmMailing.errors.unconfirmed",
  CRM_FOLLOW_UP_NO_LONGER_ELIGIBLE: "crmMailing.errors.noLongerEligible",
  TELEGRAM_MANAGED_POST_NOT_FOUND: "telegramPosts.errors.postNotFound",
  TELEGRAM_POST_GROUP_NOT_FOUND: "telegramPosts.errors.groupNotFound",
  TELEGRAM_POST_TITLE_REQUIRED: "telegramPosts.errors.titleRequired",
  TELEGRAM_POST_ASSIGNED_MEMBER_REQUIRED:
    "telegramPosts.errors.assignedMemberRequired",
  TELEGRAM_POST_CONTENT_REQUIRED: "telegramPosts.errors.contentRequired",
  TELEGRAM_POST_INVALID_SCHEDULE: "telegramPosts.errors.invalidSchedule",
  TELEGRAM_POST_SCHEDULE_IN_PAST: "telegramPosts.errors.scheduleInPast",
  TELEGRAM_POST_SCHEDULE_DUPLICATE: "telegramPosts.errors.scheduleDuplicate",
  TELEGRAM_POST_SEND_UNCONFIRMED: "telegramPosts.errors.sendUnconfirmed",
  TELEGRAM_POST_SEND_CHECKS_STOPPED: "telegramPosts.errors.sendChecksStopped",
  TELEGRAM_POST_MISSING_UNPROVEN: "telegramPosts.errors.missingUnproven",
  TELEGRAM_POST_RECOVERY_CHANGED: "telegramPosts.errors.recoveryChanged",
  TELEGRAM_POST_SCHEDULE_IN_PROGRESS: "telegramPosts.errors.scheduleInProgress",
  TELEGRAM_POST_CHANGED_DURING_SCHEDULING: "telegramPosts.errors.changedDuringScheduling",
  TELEGRAM_PUBLICATION_SLOT_INVALID: "telegramPosts.errors.publicationSlotInvalid",
  TELEGRAM_PUBLICATION_SLOT_OCCUPIED: "telegramPosts.errors.publicationSlotOccupied",
  TELEGRAM_POST_INVALID_TIMEZONE: "telegramPosts.errors.invalidTimezone",
  TELEGRAM_POST_ALREADY_IN_TARGET_CHANNEL:
    "telegramPosts.errors.alreadyInTargetChannel",
  TELEGRAM_POST_GROUP_ALREADY_IN_TARGET_CHANNEL:
    "telegramPosts.errors.groupAlreadyInTargetChannel",
  TELEGRAM_POST_PUBLISH_FAILED: "telegramPosts.errors.publishFailed",
  TELEGRAM_POST_IMAGE_UNAVAILABLE: "telegramPosts.errors.imageUnavailable",
  TELEGRAM_POST_IMPORT_ROW_INVALID: "telegramPosts.errors.importRowInvalid",
  TELEGRAM_POST_IMPORT_ROW_FAILED: "telegramPosts.errors.importRowFailed",
  TELEGRAM_POST_IMPORT_DEPENDENCY_FAILED: "telegramPosts.errors.importDependencyFailed",
  TELEGRAM_POST_NOT_EDITABLE: "telegramPosts.errors.notEditable",
  TELEGRAM_POST_ACTION_FAILED: "telegramPosts.errors.actionFailed",
  TELEGRAM_POST_NOTHING_TO_DO: "telegramPosts.errors.nothingToDo",
  TELEGRAM_POST_CHANGED_MEANWHILE: "telegramPosts.errors.changedMeanwhile",
  TELEGRAM_POST_LINKED_BY_SCHEDULED: "telegramPosts.errors.linkedByScheduled",
  TELEGRAM_POST_NOTHING_TO_RESCHEDULE: "telegramPosts.errors.nothingToReschedule",
  TELEGRAM_POST_RETURNED_TO_DRAFT: "telegramPosts.errors.returnedToDraft",
  TELEGRAM_POST_NOT_SCHEDULED: "telegramPosts.errors.notScheduled",
  TELEGRAM_POST_BATCH_LIMIT_EXCEEDED: "telegramPosts.errors.batchLimitExceeded",
  TELEGRAM_POST_IMAGES_NOT_EDITABLE: "telegramPosts.errors.imagesNotEditable",
  TELEGRAM_POST_MEDIA_NOT_REPLACEABLE:
    "telegramPosts.errors.mediaNotReplaceable",
  TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE:
    "telegramPosts.errors.publishSourceUnavailable",
  TELEGRAM_POST_OTHER_BOT_EDIT_REFUSED:
    "telegramPosts.errors.otherBotEditRefused",
  TELEGRAM_POST_OTHER_BOT_EDIT_PARTIAL:
    "telegramPosts.errors.otherBotEditPartial",
  TELEGRAM_POST_EDIT_REFUSED: "telegramPosts.errors.editRefused",
  TELEGRAM_POST_EDIT_PARTIAL: "telegramPosts.errors.editPartial",
  TELEGRAM_POST_TELEGRAM_REFERENCE_MISSING:
    "telegramPosts.errors.telegramReferenceMissing",
  TELEGRAM_POST_PLANNER_RANGE_INVALID:
    "telegramPosts.errors.plannerRangeInvalid",
  TELEGRAM_POST_PLANNER_NO_ASSIGNMENTS:
    "telegramPosts.errors.plannerNoAssignments",
  TELEGRAM_POST_PLANNER_FORMAT_NOT_FOUND:
    "telegramPosts.errors.plannerFormatNotFound",
  TELEGRAM_POST_PLANNER_SLOT_NOT_FOUND:
    "telegramPosts.errors.plannerSlotNotFound",
  TELEGRAM_POST_CALENDAR_RANGE_INVALID:
    "telegramPosts.errors.calendarRangeInvalid",
  TELEGRAM_POST_CALENDAR_RANGE_TOO_LARGE:
    "telegramPosts.errors.calendarRangeTooLarge",
  TELEGRAM_POST_MANUAL_LINK_BLOCKED: "telegramPosts.errors.manualLinkBlocked",
  TELEGRAM_POST_LINK_INVALID: "telegramPosts.errors.linkInvalid",
  TELEGRAM_POST_LINK_CHANNEL_MISMATCH:
    "telegramPosts.errors.linkChannelMismatch",
  TELEGRAM_POST_LINK_TAKEN: "telegramPosts.errors.linkTaken",
  TELEGRAM_POST_MEDIA_URL_INVALID: "telegramPosts.errors.mediaUrlInvalid",
  TELEGRAM_POST_MEDIA_EMPTY: "telegramPosts.errors.mediaEmpty",
  TELEGRAM_POST_MEDIA_TOO_LARGE: "telegramPosts.errors.mediaTooLarge",
  TELEGRAM_POST_MEDIA_INVALID: "telegramPosts.errors.mediaInvalid",
  TELEGRAM_POST_MEDIA_ALBUM_INVALID: "telegramPosts.errors.mediaInvalid",
  CROSS_PROMOTION_UNSENT_SLOT_CHANGE:
    "telegramPosts.errors.crossPromotionUnsentSlotChange",
  CROSS_PROMOTION_PLAN_NOT_FOUND:
    "telegramPosts.errors.crossPromotionPlanNotFound",
  CROSS_PROMOTION_PLAN_HELD:
    "telegramPosts.errors.crossPromotionPlanHeld",
  CROSS_PROMOTION_REMOVAL_UNCONFIRMED:
    "telegramPosts.errors.crossPromotionRemovalUnconfirmed",
  CROSS_PROMOTION_PENDING_CLOSED:
    "telegramPosts.errors.crossPromotionPendingClosed",
  CROSS_PROMOTION_PENDING_NOT_FOUND:
    "telegramPosts.errors.crossPromotionPendingNotFound",
  CROSS_PROMOTION_PLAN_CANCELLED:
    "telegramPosts.errors.crossPromotionPlanCancelled",
  CROSS_PROMOTION_PLAN_CHANGED:
    "telegramPosts.errors.crossPromotionPlanChanged",
  CROSS_PROMOTION_PLAN_HOLD_UNAVAILABLE:
    "telegramPosts.errors.crossPromotionPlanBusy",
  CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE:
    "telegramPosts.errors.crossPromotionNotSchedulable",
  CROSS_PROMOTION_PLAN_INVALID:
    "telegramPosts.errors.crossPromotionPlanInvalid",
  CROSS_PROMOTION_PLACEMENT_FAILED:
    "telegramPosts.errors.crossPromotionPlacementFailed",
  CROSS_PROMOTION_PLACEMENT_NEEDS_CHECK:
    "telegramPosts.errors.crossPromotionPlacementNeedsCheck",
  CROSS_PROMOTION_PLACEMENT_NOT_SCHEDULED:
    "telegramPosts.errors.crossPromotionPlacementNotScheduled",
  CROSS_PROMOTION_SCHEDULE_FAILED:
    "telegramPosts.errors.crossPromotionScheduleFailed",
  CROSS_PROMOTION_CLEANUP_FAILED:
    "telegramPosts.errors.crossPromotionCleanupFailed",
  CROSS_PROMOTION_STREAM_RETIRED:
    "telegramPosts.errors.crossPromotionStreamRetired",
  CROSS_PROMOTION_PUBLICATION_UPDATE_FAILED:
    "telegramPosts.errors.crossPromotionPublicationUpdateFailed",
  CROSS_PROMOTION_PUBLICATION_UPDATE_REFUSED:
    "telegramPosts.errors.crossPromotionPublicationUpdateRefused",
  CROSS_PROMOTION_PUBLICATION_UPDATE_SUPERSEDED:
    "telegramPosts.errors.crossPromotionPublicationUpdateSuperseded",
  AD_SALE_CHECKOUT_FAILED: "telegramPosts.errors.adSaleCheckoutFailed",
  AD_SALE_CHECKOUT_POST_FAILED: "telegramPosts.errors.adSaleCheckoutPostFailed",
  AD_SALE_CHECKOUT_SCHEDULE_FAILED: "telegramPosts.errors.adSaleCheckoutScheduleFailed",
  AD_SALE_CHECKOUT_TIME_PASSED: "telegramPosts.errors.adSaleCheckoutTimePassed",
  AD_SALE_CHECKOUT_PLACEMENT_GONE: "telegramPosts.errors.adSaleCheckoutPlacementGone",
  AD_SALE_CHECKOUT_NEEDS_CHECK: "telegramPosts.errors.adSaleCheckoutNeedsCheck",
  AD_SALE_CANCEL_PUBLICATIONS_FAILED: "telegramPosts.errors.adSaleCancelPublicationsFailed",
  AD_SALE_CANCEL_PUBLICATIONS_PUBLISHED: "telegramPosts.errors.adSaleCancelPublicationsPublished",
  AD_SALE_EDIT_FAILED: "telegramPosts.errors.adSaleEditFailed",
  AD_SALE_EDIT_CHANGED: "telegramPosts.errors.adSaleEditChanged",
  AD_SALE_EDIT_TIME_PASSED: "telegramPosts.errors.adSaleEditTimePassed",
  AD_SALE_EDIT_NEEDS_CHECK: "telegramPosts.errors.adSaleEditNeedsCheck",
};
import type {
  TelegramAdSaleComputedPaymentStatus,
  TelegramAdSaleStatus,
} from "../types/telegram-ad-sales";
import type { TelegramAdPlacementStatus } from "../types/telegram-ad-sales-status";
