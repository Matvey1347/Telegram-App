import { useOptionalI18n } from "@/providers/i18n-provider";
import { useIsV2 } from "@/components/layout/v2/section-tabs";

const ru = {
  title: "Уведомления", connections: "Подключения Telegram",
  hint: "Выберите, куда отправлять каждый тип сообщения.",
  scheduledConfirmation: "Публикация запланирована", publishedConfirmation: "Публикация опубликована",
  publicationCheck: "Ежедневная сверка публикаций", coverage: "Запас публикаций",
  autopilot: "Отчёт автопилота AI Posting", autopilotError: "Отчёт AI Posting с ошибками",
  ai: "AI Posting", confirmations: "Подтверждения публикаций", daily: "Сверка публикаций",
  checkHint: "Раз в день в 09:00: сколько запланированных на вчера постов вышло в каждом канале. Каналы, где вышло не всё, идут первыми.",
  enabled: "Уведомлять о запасе публикаций",
  coverageHint: "Когда осталось три дня или на сегодня ничего не запланировано.",
  exclude: "Исключить каналы", all: "Нет исключений", search: "Поиск каналов",
  empty: "Активных каналов пока нет.", preview: "Предпросмотр", previewAll: "Предпросмотр сообщений",
  example: "Как выглядят сообщения", channel: "Канал для предпросмотра",
  sample: "Цифры в предпросмотре приведены для примера.",
  retry: "Повторить", save: "Сохранить", saving: "Сохраняем…",
  saveError: "Не удалось сохранить настройки. Попробуйте ещё раз.",
  loadError: "Не удалось загрузить настройки.", previewError: "Не удалось загрузить предпросмотр.",
  TELEGRAM_PRIVATE: "Лично", TELEGRAM_GROUP: "В группу", DISABLED: "Выключено", IN_APP: "В приложении",
};

const en: typeof ru = {
  title: "Notifications", connections: "Telegram connections",
  hint: "Choose where to receive each notification.",
  scheduledConfirmation: "Post scheduled", publishedConfirmation: "Post published",
  publicationCheck: "Daily publication check", coverage: "Scheduled posts",
  autopilot: "AI Posting autopilot report", autopilotError: "AI Posting error report",
  ai: "AI Posting", confirmations: "Publication confirmations", daily: "Publication check",
  checkHint: "Every day at 09:00, see how many of yesterday’s scheduled posts went live. Channels with missed posts appear first.",
  enabled: "Alert me when scheduled posts run low",
  coverageHint: "When three days of posts remain or nothing is scheduled today.",
  exclude: "Exclude channels", all: "All active channels included", search: "Search channels",
  empty: "No active channels yet.", preview: "Preview", previewAll: "Preview messages",
  example: "Message previews", channel: "Preview channel", sample: "The figures in the preview are examples.",
  retry: "Retry", save: "Save", saving: "Saving…", saveError: "Could not save settings. Try again.",
  loadError: "Could not load settings.", previewError: "Could not load preview.",
  TELEGRAM_PRIVATE: "Personal", TELEGRAM_GROUP: "Group", DISABLED: "Off", IN_APP: "In app",
};

/** The classic page has room for the full name of each destination. */
const classic = {
  ru: { ...ru, TELEGRAM_PRIVATE: "Лично через системного бота", TELEGRAM_GROUP: "В Telegram-группу" },
  en: { ...en, TELEGRAM_PRIVATE: "Personal, by the system bot", TELEGRAM_GROUP: "To the Telegram group" },
};

export function useDeliveryCopy() {
  const v2 = useIsV2();
  const locale = useOptionalI18n()?.locale;
  if (!v2) return locale === "en" ? classic.en : classic.ru;
  return locale === "en" ? en : ru;
}
