"use client";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { useForm } from "react-hook-form";
import type {
  TelegramBotApplicationType,
  TelegramBotRuntimeEnvironment,
} from "@telegram-system/shared";
import type { TelegramBot } from "@/lib/api";
import {
  Button,
  ConfirmDeleteModal,
  CustomSelect,
  FormField,
  Input,
  Modal,
} from "@/components/ui/primitives";
import { runtimeAppPresentation } from "./runtime-app-presentation";
import { RuntimeProfileModal } from "./runtime-profile-modal";
import { useUiText } from "@/i18n/ui-text";

const RuntimeDeletionModal = dynamic(
  () =>
    import("./telegram-bot-runtime-deletion-modal").then(
      (module) => module.TelegramBotRuntimeDeletionModal,
    ),
  { loading: () => null },
);

export type BotRuntimeConfig = {
  bot: TelegramBot;
  environment: TelegramBotRuntimeEnvironment;
};
export type BotDeleteConfirmation = {
  bot: TelegramBot;
  environment?: TelegramBotRuntimeEnvironment;
};
export type BotDeleteChoice = {
  bot: TelegramBot;
  environment: TelegramBotRuntimeEnvironment;
};

export function TelegramBotActionModals({
  ru = false,
  createOpen,
  createSaving,
  onCreateClose,
  onCreate,
  switching,
  switchingSaving,
  onSwitchClose,
  onSwitch,
  runtimeConfig,
  runtimeSaving,
  onRuntimeClose,
  onRuntimeSave,
  profileConfig,
  profileSaving,
  onProfileClose,
  onProfileSave,
  deleteConfirmation,
  onDeleteConfirmationClose,
  onConfirmDelete,
  deleteChoice,
  onDeleteChoiceClose,
  onDeleteChoiceRuntime,
  onDeleteChoiceBot,
}: {
  ru?: boolean;
  createOpen: boolean;
  createSaving: boolean;
  onCreateClose: () => void;
  onCreate: (values: { botToken: string }) => void;
  switching: TelegramBot | null;
  switchingSaving: boolean;
  onSwitchClose: () => void;
  onSwitch: (applicationType: TelegramBotApplicationType) => void;
  runtimeConfig: BotRuntimeConfig | null;
  runtimeSaving: boolean;
  onRuntimeClose: () => void;
  onRuntimeSave: (botToken: string) => void;
  profileConfig: BotRuntimeConfig | null;
  profileSaving: boolean;
  onProfileClose: () => void;
  onProfileSave: (input: { name?: string }) => void;
  deleteConfirmation: BotDeleteConfirmation | null;
  onDeleteConfirmationClose: () => void;
  onConfirmDelete: () => void | Promise<unknown>;
  deleteChoice: BotDeleteChoice | null;
  onDeleteChoiceClose: () => void;
  onDeleteChoiceRuntime: (environment: TelegramBotRuntimeEnvironment) => void;
  onDeleteChoiceBot: () => void;
}) {
  const tx = useUiText();
  return (
    <>
      {createOpen ? (
        <CreateBotModal
          open
          ru={ru}
          saving={createSaving}
          onClose={onCreateClose}
          onSubmit={onCreate}
        />
      ) : null}
      {switching ? (
        <SwitchApplicationModal
          bot={switching}
          ru={ru}
          saving={switchingSaving}
          onClose={onSwitchClose}
          onSubmit={onSwitch}
        />
      ) : null}
      {runtimeConfig ? (
        <RuntimeTokenModal
          config={runtimeConfig}
          ru={ru}
          saving={runtimeSaving}
          onClose={onRuntimeClose}
          onSubmit={onRuntimeSave}
        />
      ) : null}
      {profileConfig ? (
        <RuntimeProfileModal
          key={`${profileConfig.bot.id}:${profileConfig.environment}`}
          config={profileConfig}
          ru={ru}
          saving={profileSaving}
          onClose={onProfileClose}
          onSubmit={onProfileSave}
        />
      ) : null}
      {deleteConfirmation ? (
        <ConfirmDeleteModal
          open
          entityName={
            deleteConfirmation.environment || deleteConfirmation.bot.label
          }
          description={
            deleteConfirmation.environment
              ? deleteConfirmation.environment === "LOCAL"
                ? tx("This permanently removes the local token and webhook state.")
                : tx("This permanently removes the production token and webhook state.")
              : tx("This permanently removes every runtime and the bot configuration from this workspace.")
          }
          onClose={onDeleteConfirmationClose}
          onConfirm={onConfirmDelete}
          label={
            deleteConfirmation.environment ? tx("Delete runtime") : tx("Delete bot")
          }
        />
      ) : null}
      {deleteChoice ? (
        <RuntimeDeletionModal
          choice={deleteChoice}
          ru={ru}
          onClose={onDeleteChoiceClose}
          onDeleteRuntime={onDeleteChoiceRuntime}
          onDeleteBot={onDeleteChoiceBot}
        />
      ) : null}
    </>
  );
}

function CreateBotModal({
  ru,
  open,
  saving,
  onClose,
  onSubmit,
}: {
  ru: boolean;
  open: boolean;
  saving: boolean;
  onClose: () => void;
  onSubmit: (values: { botToken: string }) => void;
}) {
  const tx = useUiText();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<{ botToken: string }>();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={ru ? "Подключить Telegram-бота" : "Connect Telegram bot"}
      loading={saving}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={onClose}>
            {ru ? "Отмена" : "Cancel"}
          </Button>
          <Button type="submit" form="create-bot-form" loading={saving}>
            {ru ? "Подключить" : "Connect"}
          </Button>
        </div>
      }
    >
      <form
        id="create-bot-form"
        className="space-y-4"
        onSubmit={handleSubmit(onSubmit)}
      >
        <FormField
          label={ru ? "Токен бота" : "Bot token"}
          required
          error={errors.botToken ? (ru ? "Обязательное поле" : "Required field") : undefined}
        >
          <Input
            type="password"
            autoComplete="off"
            placeholder={tx("123456:ABC...")}
            {...register("botToken", { required: true })}
          />
        </FormField>
      </form>
    </Modal>
  );
}

function RuntimeTokenModal({
  ru,
  config,
  saving,
  onClose,
  onSubmit,
}: {
  ru: boolean;
  config: BotRuntimeConfig;
  saving: boolean;
  onClose: () => void;
  onSubmit: (botToken: string) => void;
}) {
  const tx = useUiText();
  const [botToken, setBotToken] = useState("");
  const exists = config.bot.runtimes.some(
    (runtime) => runtime.environment === config.environment,
  );
  return (
    <Modal
      open
      onClose={onClose}
      loading={saving}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={onClose}>
            {ru ? "Отмена" : "Cancel"}
          </Button>
          <Button
            type="submit"
            form="runtime-token-form"
            loading={saving}
            disabled={!botToken.trim()}
          >
            {ru ? (exists ? "Сохранить токен" : "Подключить бота") : (exists ? "Save token" : "Connect runtime")}
          </Button>
        </div>
      }
      title={ru ? `${exists ? "Обновить" : "Подключить"} ${config.environment === "LOCAL" ? "локального" : "рабочего"} бота` : `${exists ? "Update" : "Connect"} ${config.environment === "LOCAL" ? "local" : "production"} runtime`}
    >
      <form
        id="runtime-token-form"
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(botToken);
        }}
      >
        <p className="text-sm text-neutral-400">
          {config.environment === "PRODUCTION"
            ? ru ? "Рабочий токен проверяется и сохраняется здесь. Он активируется после развёртывания рабочего API с публичным адресом webhook." : "The production token is verified and saved here. It becomes active only after the production API is deployed with a public webhook URL."
            : ru ? "Локальный токен проверяется и сохраняется здесь. Он активируется автоматически, когда API получит доступный локальный адрес webhook." : "The local token is verified and saved here. It activates automatically when this API has a reachable local webhook URL."}
        </p>
        <FormField label={ru ? "Токен BotFather" : "BotFather token"} required>
          <Input
            type="password"
            value={botToken}
            onChange={(event) => setBotToken(event.target.value)}
            placeholder={tx("123456:ABC...")}
            autoComplete="off"
            required
          />
        </FormField>
      </form>
    </Modal>
  );
}

function SwitchApplicationModal({
  ru,
  bot,
  saving,
  onClose,
  onSubmit,
}: {
  ru: boolean;
  bot: TelegramBot;
  saving: boolean;
  onClose: () => void;
  onSubmit: (applicationType: TelegramBotApplicationType) => void;
}) {
  return (
    <SwitchApplicationForm
      key={bot.id}
      bot={bot}
      ru={ru}
      saving={saving}
      onClose={onClose}
      onSubmit={onSubmit}
    />
  );
}

export function SwitchApplicationForm({
  ru = false,
  bot,
  saving,
  onClose,
  onSubmit,
}: {
  ru?: boolean;
  bot: TelegramBot;
  saving: boolean;
  onClose: () => void;
  onSubmit: (applicationType: TelegramBotApplicationType) => void;
}) {
  const [applicationType, setApplicationType] =
    useState<TelegramBotApplicationType>(bot.applicationType);
  const options = useMemo(
    () =>
      bot.applications
        .filter((option) => option.eligible)
        .map((option) => ({
          value: option.type,
          label: ru && option.type === "NONE" ? "Доступ" : option.label,
          iconEmoji: runtimeAppPresentation(option.type).emoji,
          tone: "info" as const,
        })),
    [bot, ru],
  );
  const selected = bot.applications.find(
    (option) => option.type === applicationType,
  );
  const current = bot.applications.find(
    (option) => option.type === bot.applicationType,
  );
  const selectedLabel = ru && selected?.type === "NONE" ? "Доступ" : selected?.label;
  const currentLabel = ru && current?.type === "NONE" ? "Доступ" : current?.label;
  const unchanged = applicationType === bot.applicationType;
  const disabled = !selected || unchanged || saving;
  const impactText = ru ? (unchanged
    ? `Сейчас активно приложение ${currentLabel || "бота"}. Выберите другое приложение, чтобы изменить поведение бота.`
    : applicationType === "NONE"
      ? `Приложение ${currentLabel || "бота"} будет остановлено, а его webhook удалён. Настройки сохранятся.`
      : bot.applicationType === "NONE"
        ? `Приложение ${selectedLabel || "бота"} будет включено, его webhook настроен, а команды бота обновлены.`
        : `Приложение ${currentLabel || "бота"} будет остановлено, а ${selectedLabel || "новое приложение"} включено. Webhook и команды бота будут заменены.`) : unchanged
    ? `${currentLabel || "This app"} is currently active. Select a different runtime app to change the bot behavior.`
    : applicationType === "NONE"
      ? `This will stop ${currentLabel || "the current runtime"} and remove its webhook. Saved configuration will remain available.`
      : bot.applicationType === "NONE"
        ? `This will enable ${selectedLabel || "the selected app"}, configure its webhook, and update the bot commands.`
        : `This will stop ${currentLabel || "the current runtime"}, then enable ${selectedLabel || "the selected app"}. The webhook and bot commands will be replaced.`;

  return (
    <Modal
      open
      onClose={onClose}
      title={ru ? "Изменить приложение бота" : "Change bot app"}
      loading={saving}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={onClose}>
            {ru ? "Отмена" : "Cancel"}
          </Button>
          <Button
            type="submit"
            form="switch-application-form"
            loading={saving}
            disabled={disabled}
          >
            {applicationType === "NONE"
              ? (ru ? "Отключить приложение" : "Disable runtime")
              : (ru ? `Переключить на ${selectedLabel || "приложение"}` : `Switch to ${selectedLabel || "app"}`)}
          </Button>
        </div>
      }
    >
      <form
        id="switch-application-form"
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(applicationType);
        }}
      >
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">
          <p className="font-medium">{ru ? `Вы меняете назначение бота ${bot.label}.` : `You are changing what ${bot.label} does.`}</p>
          <p className="mt-1 text-amber-100/80">{impactText}</p>
        </div>
        <FormField label={ru ? "Приложение бота" : "Runtime app"}>
          <CustomSelect
            value={applicationType}
            onChange={(value) =>
              setApplicationType(value as TelegramBotApplicationType)
            }
            options={options}
            searchable={false}
          />
        </FormField>
        {selected?.unavailableReason ? (
          <p className="text-sm text-amber-300">{selected.unavailableReason}</p>
        ) : null}
        {unchanged ? (
          <p className="text-sm text-neutral-400">
            {ru ? "Это приложение уже выбрано. Выберите другое приложение." : "This app is already selected. Choose another app to make a change."}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
