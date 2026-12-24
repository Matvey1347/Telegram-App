export type TelegramAdvertiserStatus =
  | "LEAD"
  | "ACTIVE"
  | "INACTIVE"
  | "LOST"
  | "BLOCKED"
  | "ARCHIVED";

export type TelegramAdvertiserLifecycleStage =
  | "NEW"
  | "CONTACTED"
  | "QUALIFIED"
  | "CUSTOMER"
  | "REPEAT_CUSTOMER"
  | "REACTIVATION"
  | "CHURNED";

export type TelegramAdvertiserContactType =
  | "TELEGRAM_USERNAME"
  | "TELEGRAM_USER_ID"
  | "PHONE"
  | "EMAIL"
  | "WEBSITE"
  | "INSTAGRAM"
  | "OTHER";

export type TelegramAdCrmDealStage =
  | "NEW_LEAD"
  | "CONTACTED"
  | "NEED_IDENTIFIED"
  | "OFFER_PREPARED"
  | "OFFER_SENT"
  | "NEGOTIATION"
  | "SLOT_RESERVED"
  | "WAITING_PAYMENT"
  | "PAID"
  | "SCHEDULED"
  | "PUBLISHED"
  | "COMPLETED"
  | "LOST";

export type TelegramAdvertiserActivityType =
  | "ADVERTISER_CREATED"
  | "CONTACT_ADDED"
  | "NOTE_ADDED"
  | "MANUAL_CONTACT"
  | "OUTREACH_PLANNED"
  | "OUTREACH_COMPLETED"
  | "CLIENT_REPLIED"
  | "OFFER_SENT"
  | "SALE_CREATED"
  | "SALE_STAGE_CHANGED"
  | "SLOT_RESERVED"
  | "PAYMENT_RECORDED"
  | "PLACEMENT_SCHEDULED"
  | "PLACEMENT_PUBLISHED"
  | "PLACEMENT_COMPLETED"
  | "FOLLOW_UP_CREATED"
  | "FOLLOW_UP_COMPLETED"
  | "FOLLOW_UP_SKIPPED"
  | "CLIENT_DECLINED"
  | "CLIENT_REQUESTED_LATER_CONTACT"
  | "CLIENT_REACTIVATED"
  | "ADVERTISER_MERGED"
  | "OWNER_CHANGED"
  | "STATUS_CHANGED";

export type TelegramAdvertiserTaskType =
  | "FOLLOW_UP"
  | "PAYMENT_FOLLOW_UP"
  | "REQUEST_FEEDBACK"
  | "OFFER_FREE_SLOT"
  | "REACTIVATION"
  | "PREPARE_OFFER"
  | "MANUAL";

export type TelegramAdvertiserTaskStatus =
  | "OPEN"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "SKIPPED"
  | "CANCELLED";

export type TelegramAdvertiserTaskPriority =
  | "LOW"
  | "NORMAL"
  | "HIGH"
  | "URGENT";
