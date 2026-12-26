import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TelegramBot } from "@/lib/api";
import { SwitchApplicationForm, TelegramBotActionModals } from "./telegram-bot-action-modals";
import { TelegramBotRuntimeDeletionModal } from "./telegram-bot-runtime-deletion-modal";

const bot: TelegramBot = {
  id: "bot-1",
  workspaceId: "workspace-1",
  label: "Admissions bot",
  isActive: true,
  applicationType: "FINANCE",
  channelAccessSummary: {
    totalChannels: 1,
    canPost: 1,
    canManageInviteLinks: 0,
    canViewStats: 0,
  },
  applicationSummary: null,
  runtimes: [
    {
      id: "runtime-prod",
      environment: "PRODUCTION",
      isProcessOwner: true,
      firstName: "Admissions bot",
      botTokenMasked: "123:***",
      tokenState: "SAVED",
      runtimeStatus: "ACTIVE",
      webhookStatus: "CONFIGURED",
      webhookConnectionStatus: "CONNECTED",
      webApp: { status: "NOT_CONFIGURED", url: null },
      miniApp: { status: "NOT_CONFIGURED", actualUrl: null },
    },
  ],
  applications: [
    {
      type: "NONE",
      label: "No runtime app",
      description: "Disable the runtime.",
      availability: "GLOBAL",
      eligible: true,
    },
    {
      type: "FINANCE",
      label: "Finance",
      description: "Manage consumer finance.",
      availability: "GLOBAL",
      eligible: true,
    },
  ],
};

describe("SwitchApplicationForm", () => {
  it("explains the runtime change without requiring a magic phrase", () => {
    render(
      <SwitchApplicationForm
        bot={bot}
        saving={false}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.queryByText(/CHANGE BOT TYPE/i)).toBeNull();
    expect(
      screen.getByText(
        /select a different runtime app to change the bot behavior/i,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /switch to finance/i }),
    ).toBeDisabled();
  });
});

it("shows the connection dialog in Russian only when requested", () => {
  const props = {
    createOpen: true, createSaving: false, onCreateClose: vi.fn(), onCreate: vi.fn(),
    switching: null, switchingSaving: false, onSwitchClose: vi.fn(), onSwitch: vi.fn(),
    runtimeConfig: null, runtimeSaving: false, onRuntimeClose: vi.fn(), onRuntimeSave: vi.fn(),
    profileConfig: null, profileSaving: false, onProfileClose: vi.fn(), onProfileSave: vi.fn(),
    deleteConfirmation: null, onDeleteConfirmationClose: vi.fn(), onConfirmDelete: vi.fn(),
    deleteChoice: null, onDeleteChoiceClose: vi.fn(), onDeleteChoiceRuntime: vi.fn(), onDeleteChoiceBot: vi.fn(),
  };
  const view = render(<TelegramBotActionModals {...props} ru />);
  expect(screen.getByText("Подключить Telegram-бота")).toBeInTheDocument();
  expect(screen.getByText("Токен бота")).toBeInTheDocument();
  view.rerender(<TelegramBotActionModals {...props} />);
  expect(screen.getByText("Connect Telegram bot")).toBeInTheDocument();
  view.rerender(<TelegramBotActionModals {...props} createOpen={false} ru runtimeConfig={{ bot, environment: "PRODUCTION" }} />);
  expect(screen.getByText("Обновить рабочего бота")).toBeInTheDocument();
  view.rerender(<TelegramBotActionModals {...props} createOpen={false} ru runtimeConfig={{ bot, environment: "LOCAL" }} />);
  expect(screen.getByText("Подключить локального бота")).toBeInTheDocument();
  view.rerender(<TelegramBotActionModals {...props} createOpen={false} ru profileConfig={{ bot, environment: "PRODUCTION" }} />);
  expect(screen.getByText("Изменить профиль рабочего бота в Telegram")).toBeInTheDocument();
  view.rerender(<TelegramBotActionModals {...props} createOpen={false} ru switching={bot} />);
  expect(screen.getByText("Изменить приложение бота")).toBeInTheDocument();
  view.unmount();
  render(<TelegramBotRuntimeDeletionModal ru choice={{ bot, environment: "PRODUCTION" }} onClose={vi.fn()} onDeleteRuntime={vi.fn()} onDeleteBot={vi.fn()} />);
  expect(screen.getByText("Удалить данные бота")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Удалить бота из системы" })).toBeInTheDocument();
});
