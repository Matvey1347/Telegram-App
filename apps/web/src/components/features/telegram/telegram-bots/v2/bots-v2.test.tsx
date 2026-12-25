import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { telegramBotsApi, type TelegramBot } from "@/lib/api";
import { botBillingApi } from "@/lib/features/finance/bot-billing-api";
import { configuredBotsApi } from "@/lib/features/telegram/configured-bots-api";
import { TelegramBotsPage } from "../telegram-bots-page";

vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => true }));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("../telegram-support-inbox", () => ({
  useTelegramSupport: () => ({ data: [{ product: "GROSHLY", configured: true, open: 3, needsReply: 1 }] }),
  TelegramSupportInbox: () => <div>inbox</div>,
  BotSupportPanel: () => null,
}));

const TOKEN = "123456:SECRET-MASKED";

function bot(id: string, applicationType: "FINANCE" | "NONE", name: string): TelegramBot {
  return {
    id,
    workspaceId: "w",
    label: name,
    isActive: true,
    applicationType,
    channelAccessSummary: { totalChannels: 2, canPost: 1, canManageInviteLinks: 1, canViewStats: 0 },
    applicationSummary: null,
    applications: [],
    runtimes: [
      {
        id: `${id}-prod`,
        environment: "PRODUCTION",
        isProcessOwner: true,
        firstName: name,
        username: `${id}_bot`,
        botTokenMasked: TOKEN,
        tokenState: "SAVED",
        runtimeStatus: "ACTIVE",
        webhookStatus: "CONFIGURED",
        webhookConnectionStatus: "CONNECTED",
        webApp: { status: "NOT_CONFIGURED", url: null },
        miniApp: { status: "NOT_CONFIGURED", actualUrl: null },
      },
    ],
  };
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TelegramBotsPage />
    </QueryClientProvider>,
  );
}

describe("Telegram bots in v2", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(botBillingApi, "overview").mockResolvedValue({
      analytics: {
        registeredUsers: 40, paidUsers: 10, grantedUsers: 2, freeUsers: 28, activeSubscriptions: 9,
        monthly: 6, yearly: 3, canceled: 1, failedPayments: 4,
        mrr: [{ currency: "XTR", amountMinor: 500 }], collectedRevenue: [],
      },
    } as unknown as Awaited<ReturnType<typeof botBillingApi.overview>>);
    vi.spyOn(telegramBotsApi, "list").mockResolvedValue([
      bot("access", "NONE", "Access bot"),
      bot("fin", "FINANCE", "Groshly"),
    ]);
    vi.spyOn(configuredBotsApi, "overview").mockResolvedValue({
      financeBot: null,
      systemBot: {
        analytics: { registeredUsers: 7, enabledUsers: 7, activeUsers: 5 },
        runtimes: [
          { environment: "PRODUCTION", name: "Nexeloq System", username: "sys_bot", description: null, avatarUrl: null, configured: true, selected: true },
        ],
      },
    });
  });

  it("lists bots as rows without tokens", async () => {
    renderPage();
    expect(await screen.findByRole("button", { name: /@access_bot/ })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /Nexeloq System/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Support · 3" })).toBeInTheDocument();
    // Small, in the title row, not a bar as wide as the page.
    expect(screen.getByRole("button", { name: "Connect bot" })).toHaveClass("nx-add");
    expect(screen.getByRole("button", { name: "Connect bot" }).parentElement).toContainElement(screen.getByRole("heading", { level: 1 }));
    expect(document.body.textContent).not.toContain(TOKEN);
  });

  it("offers every action on the bot card", async () => {
    const check = vi.spyOn(telegramBotsApi, "checkRuntime").mockResolvedValue(bot("access", "NONE", "Access bot"));
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /@access_bot/ }));
    for (const name of ["Refresh", "Edit token", "Add local version", "Edit bot", "Change app", "Delete bot"])
      expect(screen.getByRole("button", { name })).toBeEnabled();
    expect(document.body.textContent).not.toContain(TOKEN);
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(check).toHaveBeenCalledWith("access", "PRODUCTION");
    await userEvent.click(screen.getByRole("button", { name: "Local" }));
    expect(screen.getByRole("button", { name: "Connect local test bot" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "All bots" }));
    expect(screen.getByRole("button", { name: /@access_bot/ })).toBeInTheDocument();
  });

  it("opens Groshly management and support from its card", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /@fin_bot/ }));
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("menuitem", { name: "Analytics" })).toHaveAttribute(
      "href",
      "/telegram-bots/fin/finance?environment=PRODUCTION",
    );
    expect(screen.getByRole("button", { name: /Requests.*3 open/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete bot" })).toBeNull();
    expect(document.body.textContent).not.toContain(TOKEN);
  });

  it("keeps the system bot actions", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /Nexeloq System/ }));
    expect(screen.getByRole("button", { name: "Refresh from Telegram" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit bot" })).toBeInTheDocument();
  });

  it("shows the metrics of the chosen Groshly version", async () => {
    const groshly = bot("fin", "FINANCE", "Groshly");
    const metrics = (registeredUsers: number) => ({ registeredUsers, paidUsers: 0, activeSubscriptions: 0, failedPayments: 0 });
    groshly.runtimes.push({ ...groshly.runtimes[0]!, id: "fin-local", environment: "LOCAL" });
    groshly.applicationSummary = { applicationType: "FINANCE", finance: { PRODUCTION: metrics(901), LOCAL: metrics(17) } };
    vi.spyOn(telegramBotsApi, "list").mockResolvedValue([groshly]);
    vi.spyOn(botBillingApi, "overview").mockImplementation(async (_, environment) => ({
      analytics: { ...metrics(environment === "LOCAL" ? 17 : 901), mrr: [], collectedRevenue: [] },
    }) as unknown as Awaited<ReturnType<typeof botBillingApi.overview>>);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /@fin_bot/ }));
    expect(screen.getByText("901")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Local" }));
    expect(screen.getByText("17")).toBeInTheDocument();
    expect(screen.queryByText("901")).toBeNull();
  });

  it("shows every Groshly number on the card at once", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /@fin_bot/ }));
    const figures = await screen.findByLabelText("Bot metrics");
    await screen.findByText("25.0%");
    for (const text of ["Registered40", "Paid10", "Conversion25.0%", "Active subscriptions9", "Failed payments4", "MRR500 XTR", "Collected revenue0"])
      expect(figures.textContent).toContain(text);
    expect(botBillingApi.overview).toHaveBeenCalledWith("fin", "PRODUCTION");
  });

  it("draws no empty frame under the system bot", async () => {
    vi.spyOn(telegramBotsApi, "list").mockResolvedValue([]);
    const view = renderPage();
    await screen.findByRole("button", { name: /Nexeloq System/ });
    expect(view.container.querySelector(".border-dashed")).toBeNull();
    expect(screen.queryByText("No connected bots yet.")).toBeNull();
  });

  it("says in one line that there are no bots at all", async () => {
    vi.spyOn(telegramBotsApi, "list").mockResolvedValue([]);
    vi.spyOn(configuredBotsApi, "overview").mockResolvedValue({ financeBot: null, systemBot: null });
    const view = renderPage();
    expect(await screen.findByText("No connected bots yet.")).toBeInTheDocument();
    expect(view.container.querySelector(".border-dashed")).toBeNull();
  });

  it("prefers the freshly read numbers over the ones cached in the list", async () => {
    const groshly = bot("fin", "FINANCE", "Groshly");
    const stale = { registeredUsers: 39, paidUsers: 3, activeSubscriptions: 0, failedPayments: 0 };
    groshly.applicationSummary = { applicationType: "FINANCE", finance: { PRODUCTION: stale } };
    vi.spyOn(telegramBotsApi, "list").mockResolvedValue([groshly]);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /@fin_bot/ }));
    const figures = await screen.findByLabelText("Bot metrics");
    await screen.findByText("25.0%");
    expect(figures.textContent).toContain("Registered40");
    expect(figures.textContent).toContain("Paid10");
  });

  it("reports a failed system bot load and retries", async () => {
    const overview = vi.spyOn(configuredBotsApi, "overview").mockRejectedValue(new Error("boom"));
    renderPage();
    expect(await screen.findByText("Could not load system bot analytics.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(overview).toHaveBeenCalledTimes(2);
  });
});
