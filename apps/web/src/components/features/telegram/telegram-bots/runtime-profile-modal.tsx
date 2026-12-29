"use client";

import { useState } from "react";
import type { TelegramBotRuntimeEnvironment } from "@telegram-system/shared";
import type { TelegramBot } from "@/lib/api";
import { Button, FormField, Input, Modal } from "@/components/ui/primitives";
import { useUiText } from "@/i18n/ui-text";

export function RuntimeProfileModal({
  ru = false,
  config,
  saving,
  onClose,
  onSubmit,
}: {
  ru?: boolean;
  config: {
    bot: TelegramBot;
    environment: TelegramBotRuntimeEnvironment;
  } | null;
  saving: boolean;
  onClose: () => void;
  onSubmit: (input: { name?: string }) => void;
}) {
  const tx = useUiText();
  const runtime = config?.bot.runtimes.find(
    (item) => item.environment === config.environment,
  );
  const fallbackAvatar = "/brand/telegram-system.png";
  const [name, setName] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const financeBot = config?.bot.applicationType === "FINANCE";

  return (
    <Modal
      open={Boolean(config)}
      onClose={onClose}
      loading={saving}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {ru ? "Отмена" : "Cancel"}
          </Button>
          <Button
            type="submit"
            form="runtime-profile-form"
            loading={saving}
            disabled={!confirmed || !name.trim()}
          >
            {ru ? (financeBot ? "Обновить имя бота" : "Обновить профиль Telegram") : (financeBot ? "Update bot name" : "Update Telegram profile")}
          </Button>
        </div>
      }
      title={ru ? `Изменить профиль ${config?.environment === "LOCAL" ? "локального" : "рабочего"} бота в Telegram` : `Edit ${config?.environment === "LOCAL" ? "local" : "production"} Telegram profile`}
    >
      <form
        id="runtime-profile-form"
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit({ name: name.trim() || undefined });
        }}
      >
        <div className="flex items-center gap-3 rounded-lg border border-neutral-800 bg-neutral-950 p-3">
          {/* Telegram and bundled brand URLs are already small, square assets. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={
              financeBot
                ? config?.environment === "LOCAL"
                  ? "/brand/groshly-dev-icon.png"
                  : "/brand/groshly-icon.png"
                : runtime?.avatarUrl || fallbackAvatar
            }
            alt={ru ? "Текущий профиль бота в Telegram" : "Current Telegram bot profile"}
            className="h-14 w-14 rounded-full object-cover"
          />
          <div className="min-w-0">
            <p className="truncate font-medium text-white">
              {runtime?.firstName || config?.bot.label}
            </p>
            <p className="text-xs text-neutral-400">
              {ru ? "Текущие данные бота из Telegram." : "Current values pulled from Telegram for this runtime."}
            </p>
          </div>
        </div>
        <FormField label={ru ? "Новое имя бота в Telegram" : "New Telegram bot name"}>
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={runtime?.firstName || tx("Finance Bot")}
            maxLength={64}
          />
        </FormField>
        <p className="text-xs text-neutral-400">
          {ru ? "Логотип бота устанавливается автоматически из ресурсов проекта при запуске." : "The bot logo is set automatically from the project assets at startup."}
        </p>
        <label className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          <span>
            {ru ? "Я понимаю, что сохранение изменит имя бота в Telegram для выбранного токена." : "I understand that saving changes the bot name in Telegram for the selected token."}
          </span>
        </label>
      </form>
    </Modal>
  );
}
