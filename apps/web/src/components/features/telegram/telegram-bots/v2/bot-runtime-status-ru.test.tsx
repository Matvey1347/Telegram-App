import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import type { TelegramBotRuntimeSummary } from "@telegram-system/shared";
import { RuntimeDetails, RuntimeSetupState } from "../bot-card-shell";

const runtime = {
  id: "b-prod",
  environment: "PRODUCTION",
  isProcessOwner: true,
  firstName: "Bot",
  username: "bot_bot",
  botTokenMasked: "123456:SECRET-MASKED",
  tokenState: "SAVED",
  runtimeStatus: "ACTIVE",
  webhookStatus: "CONFIGURED",
  webhookConnectionStatus: "CONNECTED",
  webApp: { status: "NOT_CONFIGURED", url: null },
  miniApp: { status: "NOT_CONFIGURED", actualUrl: null },
} as unknown as TelegramBotRuntimeSummary;

describe("bot runtime status block", () => {
  it("translates the status and the Finance app line in Russian v2", () => {
    render(
      <RuntimeDetails runtime={runtime} appType="FINANCE" botId="b" hideEnvironmentLabel ru />,
    );
    expect(screen.getByText("работает")).toBeInTheDocument();
    expect(screen.getByText(/Приложение Finance/)).toBeInTheDocument();
    expect(screen.getByText(/не запущено/)).toBeInTheDocument();
    expect(screen.queryByText("RUNNING")).not.toBeInTheDocument();
    expect(screen.queryByText("NOT RUNNING")).not.toBeInTheDocument();
  });

  it("keeps the classic English labels when not in Russian", () => {
    render(<RuntimeDetails runtime={runtime} appType="FINANCE" botId="b" hideEnvironmentLabel />);
    expect(screen.getByText("RUNNING")).toBeInTheDocument();
    expect(screen.getByText(/NOT RUNNING/)).toBeInTheDocument();
    expect(screen.getByText(/Finance App/)).toBeInTheDocument();
  });

  it("translates the not-connected state and the purpose badge in Russian v2 only", () => {
    const setup = render(<I18nProvider initialLocale="ru"><RuntimeSetupState environment="LOCAL" onConfigure={() => undefined} /></I18nProvider>);
    expect(screen.getByText("Локальный бот не настроен")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Подключить локального бота" })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/not configured|Connect/);
    setup.rerender(<I18nProvider initialLocale="ru"><RuntimeSetupState environment="PRODUCTION" onConfigure={() => undefined} /></I18nProvider>);
    expect(screen.getByText("Рабочий бот не настроен")).toBeInTheDocument();
    setup.rerender(<RuntimeSetupState environment="PRODUCTION" onConfigure={() => undefined} />);
    expect(screen.getByText("Production bot is not configured")).toBeInTheDocument();
    setup.unmount();

    const details = render(<RuntimeDetails runtime={runtime} appType="NONE" botId="b" hideEnvironmentLabel ru />);
    expect(screen.getByText(/Доступ/)).toBeInTheDocument();
    details.rerender(<RuntimeDetails runtime={runtime} appType="NONE" botId="b" hideEnvironmentLabel />);
    expect(screen.getByText(/Access/)).toBeInTheDocument();
  });

  it("translates the warning states in Russian v2", () => {
    const notOwner = { ...runtime, isProcessOwner: false } as TelegramBotRuntimeSummary;
    const { unmount } = render(<RuntimeDetails runtime={notOwner} appType="NONE" botId="b" hideEnvironmentLabel ru />);
    expect(screen.getByText(/не запущена в этом процессе API/)).toBeInTheDocument();
    expect(screen.queryByText(/not running in this API process/)).not.toBeInTheDocument();
    unmount();

    const inactiveProd = { ...runtime, runtimeStatus: "PENDING" } as unknown as TelegramBotRuntimeSummary;
    const prod = render(<RuntimeDetails runtime={inactiveProd} appType="NONE" botId="b" hideEnvironmentLabel ru />);
    expect(screen.getByText(/Токен сохранён. Разверните рабочий API/)).toBeInTheDocument();
    expect(screen.queryByText(/is saved/)).not.toBeInTheDocument();
    prod.unmount();

    const inactiveLocal = { ...runtime, environment: "LOCAL", runtimeStatus: "PENDING" } as unknown as TelegramBotRuntimeSummary;
    render(<RuntimeDetails runtime={inactiveLocal} appType="NONE" botId="b" hideEnvironmentLabel ru />);
    expect(document.body.textContent).toMatch(/Запустите pnpm dev:bots на этом компьютере/);
    expect(document.body.textContent).not.toMatch(/Run pnpm dev:bots/);
  });

  it("keeps the English warning states in classic", () => {
    const notOwner = { ...runtime, isProcessOwner: false } as TelegramBotRuntimeSummary;
    const { unmount } = render(<RuntimeDetails runtime={notOwner} appType="NONE" botId="b" hideEnvironmentLabel />);
    expect(screen.getByText(/not running in this API process/)).toBeInTheDocument();
    unmount();
    const inactiveProd = { ...runtime, runtimeStatus: "PENDING" } as unknown as TelegramBotRuntimeSummary;
    const prod = render(<RuntimeDetails runtime={inactiveProd} appType="NONE" botId="b" hideEnvironmentLabel />);
    expect(screen.getByText(/is saved\. Deploy/)).toBeInTheDocument();
    prod.unmount();
    const inactiveLocal = { ...runtime, environment: "LOCAL", runtimeStatus: "PENDING" } as unknown as TelegramBotRuntimeSummary;
    render(<RuntimeDetails runtime={inactiveLocal} appType="NONE" botId="b" hideEnvironmentLabel />);
    expect(document.body.textContent).toMatch(/Run pnpm dev:bots on this computer/);
  });
});
