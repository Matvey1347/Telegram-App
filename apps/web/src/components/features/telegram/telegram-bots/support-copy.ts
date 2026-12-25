"use client";

import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { useOptionalI18n } from "@/providers/i18n-provider";

const en = {
  open: "Open", closed: "Closed", allApplications: "All applications", application: "Application",
  tickets: "Support tickets", loading: "Loading tickets…", loadError: "Could not load support tickets.",
  noOpen: "No open tickets.", noClosed: "No closed tickets.", needsReply: "Needs reply", more: "More tickets",
  select: "Select a ticket to view the conversation.",
  support: "Support", sending: "Sending…", sent: "Sent", sendFailed: "Send failed",
  deleted: "Message deleted", earlier: "Earlier Telegram message",
  automatic: "Automatic reply", archived: "Automatic reply · archived", unconfirmed: "Delivery unconfirmed",
  back: "Back to tickets", close: "Close ticket", reopen: "Reopen ticket",
  lastMessage: "Last message from user", reopenError: "Could not reopen this ticket.", closeError: "Could not close this ticket.",
  replyError: "Could not confirm the reply. Retry to check the same send.",
  replyRejected: "Telegram rejected the reply. Edit the draft before sending again.",
  replyingTo: "Replying to", cancelReply: "Cancel reply",
  deleteTitle: "Delete message?", editTitle: "Edit message", cancel: "Cancel", deleteMessage: "Delete message",
  save: "Save changes", deleteHint: "The message will be deleted from the Telegram conversation.",
  editLabel: "Edit message text", changeError: "Telegram did not confirm the change. Try again.",
};

const ru: typeof en = {
  open: "Открытые", closed: "Закрытые", allApplications: "Все приложения", application: "Приложение",
  tickets: "Обращения в поддержку", loading: "Загружаем обращения…", loadError: "Не удалось загрузить обращения.",
  noOpen: "Открытых обращений нет.", noClosed: "Закрытых обращений нет.", needsReply: "Ждёт ответа", more: "Ещё обращения",
  select: "Выберите обращение, чтобы открыть переписку.",
  support: "Поддержка", sending: "Отправляется…", sent: "Отправлено", sendFailed: "Не отправлено",
  deleted: "Сообщение удалено", earlier: "Более раннее сообщение из Telegram",
  automatic: "Автоответ", archived: "Автоответ · из архива", unconfirmed: "Доставка не подтверждена",
  back: "К обращениям", close: "Закрыть обращение", reopen: "Открыть снова",
  lastMessage: "Последнее сообщение пользователя", reopenError: "Не удалось открыть обращение снова.", closeError: "Не удалось закрыть обращение.",
  replyError: "Ответ не подтверждён. Повторите — проверим ту же отправку.",
  replyRejected: "Telegram отклонил ответ. Исправьте текст и отправьте снова.",
  replyingTo: "Ответ для", cancelReply: "Отменить ответ",
  deleteTitle: "Удалить сообщение?", editTitle: "Изменить сообщение", cancel: "Отмена", deleteMessage: "Удалить сообщение",
  save: "Сохранить", deleteHint: "Сообщение будет удалено из переписки в Telegram.",
  editLabel: "Текст сообщения", changeError: "Telegram не подтвердил изменение. Повторите.",
};

export type SupportCopy = typeof en;

/** The classic design stays in English; v2 follows the chosen language. */
export function useSupportCopy(): SupportCopy {
  const v2 = useIsV2();
  const locale = useOptionalI18n()?.locale;
  return v2 && locale === "ru" ? ru : en;
}
