import type { OperationsNotificationItem } from "@telegram-system/shared";

const en = {
  bell: (unread: number) => `Notifications, ${unread} unread`,
  title: "Notifications",
  unreadCount: (unread: number) => `${unread} unread`,
  close: "Close notifications",
  readAll: "Mark all read",
  readVisible: "Mark visible read",
  readError: "Notification read status could not be saved.",
  empty: "You’re all caught up. New workspace notifications will appear here.",
  loading: "Loading notifications",
  loadError: "Notifications could not be loaded.",
  loadErrorHint: "Your unread badge is kept separate.",
  moreError: "More notifications could not be loaded.",
  retry: "Retry",
  loadingMore: "Loading…",
  loadMore: "Load more",
  end: "End of recent activity",
  unread: "Unread",
  reconnect: "Reconnect required",
  high: "High priority",
  low: "Low priority",
  messages: (count: number) => `${count} messages`,
  types: {
    CRM_MESSAGE_RECEIVED: "Message received",
    CRM_FOLLOW_UP_DUE: "Follow-up due",
    CRM_PLACEMENT_FAILURE: "Placement failure",
    TELEGRAM_ACCOUNT_REAUTH_REQUIRED: "Telegram account disconnected",
  } as Partial<Record<OperationsNotificationItem["type"], string>>,
};

const ru: typeof en = {
  bell: (unread) => `Уведомления, непрочитанных: ${unread}`,
  title: "Уведомления",
  unreadCount: (unread) => `Новых: ${unread}`,
  close: "Закрыть уведомления",
  readAll: "Прочитать все",
  readVisible: "Прочитать видимые",
  readError: "Не удалось отметить уведомления прочитанными.",
  empty: "Новых уведомлений нет. Они появятся здесь.",
  loading: "Загружаем уведомления",
  loadError: "Не удалось загрузить уведомления.",
  loadErrorHint: "Число непрочитанных на колокольчике не изменится.",
  moreError: "Не удалось загрузить следующие уведомления.",
  retry: "Повторить",
  loadingMore: "Загружаем…",
  loadMore: "Показать ещё",
  end: "Это все последние уведомления",
  unread: "Новое",
  reconnect: "Нужно переподключить",
  high: "Важное",
  low: "Неважное",
  messages: (count) => `Сообщений: ${count}`,
  types: {
    CRM_MESSAGE_RECEIVED: "Новое сообщение",
    CRM_FOLLOW_UP_DUE: "Пора написать клиенту",
    CRM_PLACEMENT_FAILURE: "Ошибка размещения",
    TELEGRAM_ACCOUNT_REAUTH_REQUIRED: "Telegram-аккаунт отключён",
  },
};

/** The bell window is shared by both designs; the classic one stays in English and never passes `russian`. */
export const notificationCopy = (russian = false) => russian ? ru : en;
