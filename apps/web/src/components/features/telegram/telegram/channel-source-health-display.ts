import type { TelegramChannelSourceHealth } from "@telegram-system/shared";
import { formatDateTime } from "@/lib/date-format";

export function sourceErrorReason(
  code: string | null | undefined,
  ru: boolean,
) {
  if (code === "CHAT_ADMIN_REQUIRED")
    return ru
      ? "нужны права администратора"
      : "administrator access is required";
  if (code === "CHANNEL_PRIVATE")
    return ru
      ? "канал закрыт или недоступен"
      : "channel is private or unavailable";
  if (code === "AUTH_KEY_UNREGISTERED")
    return ru
      ? "нужно повторно подключить Telegram"
      : "Telegram account must be reconnected";
  if (code?.startsWith("FLOOD_WAIT_"))
    return ru
      ? "Telegram временно ограничил запросы"
      : "Telegram temporarily limited requests";
  if (code === "OLDER_POSTS_DISABLED")
    return ru
      ? "сбор старых постов отключён в этой версии"
      : "older-post collection is disabled in this version";
  if (code === "CHANNEL_STATS_UNAVAILABLE")
    return ru
      ? "статистика Telegram недоступна"
      : "Telegram statistics are unavailable";
  if (code === "INVITE_LINKS_PARTIAL")
    return ru
      ? "Telegram показал только часть ссылок"
      : "Telegram returned only some invite links";
  if (code === "SYNC_UNAVAILABLE")
    return ru ? "источник недоступен" : "source is unavailable";
  if (code === "CHANNEL_STATS_FAILED")
    return ru
      ? "не удалось получить статистику Telegram"
      : "could not collect Telegram statistics";
  if (code === "POST_METRICS_FAILED")
    return ru
      ? "не удалось собрать метрики постов"
      : "could not collect post metrics";
  if (
    code === "AUDIENCE_SNAPSHOT_FAILED" ||
    code === "AUDIENCE_SNAPSHOT_UNAVAILABLE"
  )
    return ru
      ? "не удалось сохранить снимок аудитории"
      : "could not save an audience snapshot";
  return ru ? "сбор не выполнен" : "collection failed";
}

export function sourceHealthDescription(
  health: TelegramChannelSourceHealth | undefined,
  ru: boolean,
) {
  const date =
    health?.lastSuccessAt && Number.isFinite(Date.parse(health.lastSuccessAt))
      ? formatDateTime(health.lastSuccessAt, ru ? "ru" : "en")
      : null;
  const last = ru
    ? `Последний подтверждённый сбор: ${date ?? "нет данных"}`
    : `Last confirmed collection: ${date ?? "no data"}`;
  switch (health?.status) {
    case "ok":
      return `${last} · ${date ? "OK" : ru ? "состояние неизвестно" : "status unknown"}`;
    case "stale": {
      if (!date || health.ageDays == null)
        return `${last} · ${ru ? "состояние неизвестно" : "status unknown"}`;
      const days = health.ageDays;
      const plural = new Intl.PluralRules(ru ? "ru" : "en").select(days);
      const russian = {
        zero: "дней",
        one: "день",
        two: "дня",
        few: "дня",
        many: "дней",
        other: "дня",
      };
      const unit = ru ? russian[plural] : plural === "one" ? "day" : "days";
      return `${last} · ${ru ? "давно не обновлялось" : "stale"} (${days} ${unit})`;
    }
    case "disabled":
      return `${last} · ${ru ? "выключено" : "disabled"}`;
    case "error":
      if (health.errorCode === "INVITE_LINKS_PARTIAL")
        return `${last} · ${sourceErrorReason(health.errorCode, ru)}`;
      return `${last} · ${ru ? "ошибка" : "error"}: ${sourceErrorReason(health.errorCode, ru)}`;
    default:
      return `${last} · ${ru ? "состояние неизвестно" : "status unknown"}`;
  }
}
