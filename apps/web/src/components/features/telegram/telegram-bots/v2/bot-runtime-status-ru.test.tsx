import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { TelegramBotRuntimeSummary } from "@telegram-system/shared";
import { RuntimeDetails } from "../bot-card-shell";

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
});
