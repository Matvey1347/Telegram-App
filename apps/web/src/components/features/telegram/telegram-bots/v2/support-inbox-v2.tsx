"use client";

import { useMemo } from "react";
import { LayoutGrid } from "lucide-react";
import type { SupportProduct } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { SegmentedControl } from "@/components/ui/v2/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import {
  supportCopyEn,
  supportNames,
  supportProductIcon,
  SupportPresentationContext,
  type SupportCopy,
} from "../support-presentation";
import { TelegramSupportInbox } from "../telegram-support-inbox";
import { groshlyMark, nexeloqMark } from "./bot-presentation";

const ru: SupportCopy = {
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

// Bare marks: the app icons have a tile that shows inside the chip.
const icons = { NEXELOQ: nexeloqMark, GROSHLY: groshlyMark };

export function SupportInboxV2({ product, onProduct }: {
  product?: SupportProduct;
  onProduct: (product?: SupportProduct) => void;
}) {
  const copy = useOptionalI18n()?.locale === "ru" ? ru : supportCopyEn;
  const presentation = useMemo(() => ({ copy, icons }), [copy]);
  return (
    <SupportPresentationContext.Provider value={presentation}>
      <TelegramSupportInbox
        product={product}
        onProduct={onProduct}
        collapseEmpty
        renderFilter={(select) => (
          <SegmentedControl<SupportProduct | "ALL">
            ariaLabel={copy.application}
            value={product ?? "ALL"}
            onChange={(next) => select(next === "ALL" ? undefined : next)}
            options={[
              { value: "ALL", label: copy.allApplications, icon: <LayoutGrid size={16} aria-hidden /> },
              ...(["NEXELOQ", "GROSHLY"] as const).map((value) => ({
                value,
                label: supportNames[value],
                icon: <IconAvatar icon={supportProductIcon(value, icons)} decorative bordered={false} size="xs" />,
              })),
            ]}
          />
        )}
      />
    </SupportPresentationContext.Provider>
  );
}
