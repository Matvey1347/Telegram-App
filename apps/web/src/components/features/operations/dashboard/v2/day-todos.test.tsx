import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DashboardTodo } from "@telegram-system/shared";
import { getDashboardTodos, telegramSystemBotApi } from "@/lib/api";
import { DayTodos } from "./day-todos";

const access = vi.hoisted(() => ({ isOwner: true }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w1", access } }) }));
vi.mock("@/providers/i18n-provider", () => ({ useI18n: () => ({ t: (key: string) => key }), useOptionalI18n: () => null }));
vi.mock("@/components/ui/display-money-amount", () => ({ DisplayMoneyAmount: ({ money }: { money: { amount: string; currency: string } }) => <>{money.amount} {money.currency}</> }));
vi.mock("@/lib/api", () => ({ getDashboardTodos: vi.fn(), telegramSystemBotApi: { connection: vi.fn() } }));

const debt = (saleId: string, more: object = {}): DashboardTodo =>
  ({ kind: "UNPAID", saleId, title: `Buyer ${saleId}`, leads: false, amount: "300", currency: "UAH", partlyPaid: false, at: "2026-12-22T16:30:00.000Z", ...more });
const all: DashboardTodo[] = [
  debt("s1"),
  debt("s2", { amount: null, at: null, partlyPaid: true }),
  { kind: "AD_WITHOUT_POST", saleId: "s3", title: "Studio", places: ["A", "B", "C", "D"].map((channel) => ({ channel, at: "2026-12-23T10:00:00.000Z" })) },
  { kind: "VP_WITHOUT_POST", id: "f1", folder: true, title: "Swap", at: "2026-12-25T08:10:00.000Z" },
  { kind: "VP_WITHOUT_POST", id: "p1", folder: false, title: "Own", at: null },
  { kind: "BOT_POST", id: "b1", text: "Morning news" },
];
const onOpenSale = vi.fn();
const show = (items: DashboardTodo[], total = items.length) => {
  vi.mocked(getDashboardTodos).mockResolvedValue({ items, total });
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DayTodos calendar={{ days: ["2026-12-22", "2026-12-23"], timezone: "UTC" }} onOpenSale={onOpenSale} />
    </QueryClientProvider>,
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  access.isOwner = true;
  vi.mocked(telegramSystemBotApi.connection).mockResolvedValue({ botUsername: "@demo_bot" } as never);
});

describe("v2 to-do block", () => {
  it("shows three things first, then all of them, and each opens its own thing", async () => {
    show(all);
    const block = await screen.findByRole("region", { name: "To do" });
    expect((await within(block).findAllByRole("button")).map((row) => row.textContent)).toEqual([
      "Not paid: Buyer s1left: 300 UAH, out today 16:30",
      "Paid in part: Buyer s2no amount set",
      "No post: Ad · StudioA, tomorrow 10:00; B, tomorrow 10:00; C, tomorrow 10:00; more: 1",
      "Show all: 6",
    ]);
    fireEvent.click(within(block).getByRole("button", { name: "Show all: 6" }));
    const sheet = screen.getByRole("dialog", { name: "To do" });
    await within(sheet).findByRole("link", { name: /waits for a channel/ });
    expect(within(sheet).getAllByRole("link").map((row) => [row.textContent, row.getAttribute("href")])).toEqual([
      ["No post: VP · Swapout Dec 25 08:10", "/ad-campaigns?section=mutual-promotion&folderId=f1"],
      ["No post: VP · Ownno date yet", "/ad-campaigns?section=mutual-promotion&planId=p1"],
      ["A post from the bot waits for a channelMorning news", "https://t.me/demo_bot"],
      ["Notification settings", "/settings/notifications"],
    ]);
    fireEvent.click(within(sheet).getByRole("button", { name: /Studio/ }));
    expect(onOpenSale).toHaveBeenCalledWith("s3");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not ask about the bot without a bot post, and says how many more there are", async () => {
    show(all.slice(0, 5), 105);
    fireEvent.click(await screen.findByRole("button", { name: "Show all: 105" }));
    expect(screen.getByRole("link", { name: "The rest is in Sales: 100" })).toHaveAttribute("href", "/ad-sales/sales");
    expect(telegramSystemBotApi.connection).not.toHaveBeenCalled();
  });

  it("does not send the owner to Sales for promotions that did not fit", async () => {
    show(Array.from({ length: 100 }, (_, id) => ({ kind: "VP_WITHOUT_POST", id: `p${id}`, folder: false, title: "Own", at: null })), 101);
    fireEvent.click(await screen.findByRole("button", { name: "Show all: 101" }));
    expect(screen.getByText("Not shown: 1")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Sales/ })).toBeNull();
  });

  it("promises no debts only to the owner, who sees them all", async () => {
    show([]);
    expect(await screen.findByText("All done: no debts and no ads without a post.")).toBeInTheDocument();
    cleanup();
    access.isOwner = false;
    show([]);
    expect(await screen.findByText("All done.")).toBeInTheDocument();
  });

  it("says it failed instead of \"all done\"", async () => {
    vi.mocked(getDashboardTodos).mockRejectedValue(new Error("offline"));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><DayTodos calendar={{ days: [], timezone: "UTC" }} onOpenSale={onOpenSale} /></QueryClientProvider>);
    expect(await screen.findByText("Could not load the to-do list")).toBeInTheDocument();
    expect(screen.queryByText(/All done/)).toBeNull();
  });
});
