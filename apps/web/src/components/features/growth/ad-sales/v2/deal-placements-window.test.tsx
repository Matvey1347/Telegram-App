import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import "@/components/ui/v2/dialog-test";
import { SaleDetailsModal } from "../ad-sales-sale-details-modal";

const { overlaps } = vi.hoisted(() => ({ overlaps: new Map<string, object>() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales" }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("./use-deal-overlaps", () => ({ useDealOverlaps: () => overlaps }));
vi.mock("@/components/features/telegram/post-choice/use-post-choice-bot", () => ({ usePostChoiceBot: ({ wholeRow, onImported }: { wholeRow: string; onImported: (owner: string, draft: object) => void }) => ({
  connected: true, username: "bot", waitingFor: "", cancel: () => undefined, status: () => ({ state: "idle", failed: false, notListening: false }),
  take: () => onImported(wholeRow, { title: "Bot", text: "Hello", imageUrls: [], buttonRows: [] }) }) }));

type Props = React.ComponentProps<typeof SaleDetailsModal>;
const placement = (id: string, extra = {}) => ({ id, telegramChannelId: id, scheduledAt: "2030-03-01T10:00:00.000Z", timezone: "UTC", updatedAt: "1",
  status: "RESERVED", agreedPrice: "10", recommendedPrice: "12", minimumPrice: "0", paidAllocatedAmount: "0", currency: "USD", telegramAdProductId: null, ...extra });
const deal = (placements: object[], extra = {}) => ({ id: "a", advertiserId: null, advertiserName: "Ann", status: "CONFIRMED", origin: "DIRECT",
  settlementCurrency: "USD", updatedAt: "1", totalAgreedAmount: "20", totalPaidAmount: "0", outstandingAmount: "20", payments: [], placements, ...extra }) as unknown as TelegramAdSale;

let props: Props;
const open = (sale: TelegramAdSale) => {
  props = { open: true, sale, onClose: vi.fn(), accounts: [], productsByChannelId: { news: [{ id: "f", name: "1/24" }] as never }, settings: undefined, rates: undefined,
    channels: [{ id: "news", title: "News" }, { id: "city", title: "City" }] as TelegramChannel[], systemBotConnected: true, systemBotUsername: "bot",
    onSave: vi.fn(async () => undefined), onAction: vi.fn(async () => undefined) };
  render(<AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}><I18nProvider initialLocale="en">
    <QueryClientProvider client={new QueryClient()}><ToastProvider><SaleDetailsModal {...props} /></ToastProvider></QueryClientProvider>
  </I18nProvider></AppearanceProvider>);
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const edit = (card: string) => fireEvent.click(button(`Edit: ${card}`));
const top = () => within(screen.getAllByRole("dialog").at(-1)!);
beforeEach(() => overlaps.clear());

describe("placements of the v2 deal card", () => {
  it("asks each question about every placement and saves the answer", async () => {
    open(deal([placement("news"), placement("city", { managedPostId: "m", managedPost: { title: "Autumn", telegramMessageUrls: [] } })]));
    edit("When");
    expect(screen.getByRole("heading", { name: "When and for how long?" })).toBeInTheDocument();
    expect(button(/^City/)).toHaveTextContent(/City10 USD1 Mar 10:00.*publishes in.*scheduled$/);
    expect(button(/^News/)).toHaveTextContent(/1 Mar 10:00$/);
    fireEvent.click(button(/^News/));
    expect(screen.queryByLabelText("Price (USD)")).toBeNull();
    fireEvent.click(button("1/24"));
    fireEvent.click(button("Back"));
    fireEvent.click(button("Back"));
    // What was answered waits for «Save», whatever question comes next.
    edit("Payment");
    fireEvent.click(button(/^News/));
    expect(screen.getByText("Price list: 12 USD.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "11" } });
    fireEvent.click(button("Save changes"));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith(props.sale, expect.objectContaining({
      placements: [expect.objectContaining({ id: "news", agreedPrice: 11, telegramAdProductId: "f" })] }), expect.anything()));
    await waitFor(() => expect(button("Edit: Where")).toBeVisible());
  });

  it("cancels a placement only after the question", async () => {
    open(deal([placement("news")]));
    // One placement opens at once.
    edit("Where");
    fireEvent.click(button("Cancel placement"));
    expect(top().getByText(/placement in News will be cancelled/)).toBeInTheDocument();
    expect(props.onAction).not.toHaveBeenCalled();
    fireEvent.click(top().getByRole("button", { name: "Cancel placement" }));
    await waitFor(() => expect(props.onAction).toHaveBeenCalledWith(props.sale, "cancel", expect.objectContaining({ id: "news" })));
    await waitFor(() => expect(screen.getAllByRole("dialog")).toHaveLength(1));
  });

  it("does not offer to cancel a paid or a published placement", () => {
    open(deal([placement("news"), placement("city", { status: "PUBLISHED", publishedAt: "2030-03-01T10:00:00.000Z" })], {
      payments: [{ id: "pay", accountId: "x", amount: "5", currency: "USD", status: "ACTIVE", paidAt: "2030-02-01T10:00:00.000Z",
        allocations: [{ telegramAdSalePlacementId: "news", amount: "5", currency: "USD" }] }] }));
    edit("Where");
    fireEvent.click(button(/^News/));
    expect(button("Cancel placement")).toBeDisabled();
    expect(screen.getByText("It is already paid for: delete the payment first.")).toBeInTheDocument();
    fireEvent.click(button("Back"));
    fireEvent.click(button(/^City/));
    expect(screen.queryByRole("button", { name: "Cancel placement" })).toBeNull();
  });

  it("shows the bot's post first and then sets it only where there is none", async () => {
    open(deal([placement("news"), placement("city"), placement("third", { managedPostId: "m" }), placement("past", { scheduledAt: "2020-01-01T10:00:00.000Z" }), placement("off", { status: "CANCELLED" })]));
    edit("Post");
    fireEvent.click(button("One post for all"));
    fireEvent.click(button("Get the post from the bot"));
    expect(screen.getByText("Hello")).toBeInTheDocument();
    expect(props.onSave).not.toHaveBeenCalled();
    fireEvent.click(button("Save for placements: 2"));
    const text = expect.objectContaining({ text: "Hello" });
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith(props.sale, expect.objectContaining({ placements: [
      expect.objectContaining({ id: "news", managedPostDraft: text }), expect.objectContaining({ id: "city", managedPostDraft: text })] }), expect.anything()));
  });

  it("says once for all that the post comes later, and leaves out the placement that goes without one on purpose", async () => {
    open(deal([placement("news"), placement("city"), placement("third", { postPlan: "NONE" })]));
    fireEvent.click(button("One post for all"));
    expect(screen.getAllByRole("radio").map((item) => item.textContent)).toEqual(["From the bot", "Write here", "Add later", "No post"].map((name) => expect.stringContaining(name)));
    expect(button("Save for placements: 2")).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: /^Add later/ }));
    fireEvent.click(button("Save for placements: 2"));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith(props.sale, expect.objectContaining({ placements: [
      expect.objectContaining({ id: "news", postPlan: "LATER" }), expect.objectContaining({ id: "city", postPlan: "LATER" })] }), expect.anything()));
  });

  it("opens the bot post directly from the card and returns to the card", () => {
    open(deal([placement("news"), placement("city")]));
    fireEvent.click(button("One post for all"));
    expect(screen.getByRole("heading", { name: /post/i })).toBeInTheDocument();
    fireEvent.click(button("Back"));
    expect(button("Edit: Where")).toBeVisible();
    fireEvent.click(button("Add: Post"));
    fireEvent.click(button("One post for all"));
    fireEvent.click(button("Back"));
    expect(screen.getByRole("heading", { name: /post/i })).toBeVisible();
  });

  it("opens the post of the only placement without one", () => {
    open(deal([placement("news")]));
    fireEvent.click(button("Add post"));
    expect(screen.getByRole("radio", { name: /^Published post/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /post/i })).toBeInTheDocument();
    fireEvent.click(button("Back"));
    expect(button("Edit: Where")).toBeVisible();
  });

  it.each([["Add post", ["news"]], ["One post for all", ["news", "city"]]])("offers the bot at once behind «%s», also where the post was left for later", (action, ids) => {
    open(deal(ids.map((id) => placement(id, { postPlan: "LATER" }))));
    fireEvent.click(button(action));
    expect(screen.getByRole("radio", { name: /^From the bot/ })).toBeChecked();
    expect(button("Get the post from the bot")).toBeVisible();
    fireEvent.click(button("Back"));
    // Opened as a part of the deal, the question shows the saved answer.
    fireEvent.click(button("Add: Post"));
    if (ids.length > 1) fireEvent.click(button(action));
    expect(screen.getByRole("radio", { name: /^Add later/ })).toBeChecked();
    expect(props.onSave).not.toHaveBeenCalled();
  });

  it("shows the saved answer in the list of placements after leaving the button's screen", () => {
    open(deal([placement("news", { postPlan: "LATER" }), placement("city", { managedPostId: "m" })]));
    fireEvent.click(button("Add post"));
    expect(screen.getByRole("radio", { name: /^From the bot/ })).toBeChecked();
    fireEvent.click(button("Back"));
    fireEvent.click(button(/^News/));
    expect(screen.getByRole("radio", { name: /^Add later/ })).toBeChecked();
  });

  it("does not show an empty footer when no payment or post action is available", () => {
    open(deal([placement("news", { status: "PUBLISHED", publishedAt: "2020-01-01T10:00:00.000Z", managedPostId: "m" })],
      { totalPaidAmount: "20", outstandingAmount: "0" }));
    expect(screen.queryByRole("button", { name: "Add post" })).toBeNull();
    expect(screen.getByRole("dialog").querySelector(".nx-footer")).toBeNull();
  });

  it("warns about an overlap and leads to the placement", () => {
    overlaps.set("news", { channelId: "news", at: Date.parse("2030-03-01T10:30:00.000Z"), until: 0, title: "Other deal" });
    open(deal([placement("news")]));
    expect(screen.getByText("Time on top overlaps").parentElement).toHaveTextContent("News, 1 Mar 10:30: Other deal");
    fireEvent.click(button("Move"));
    expect(screen.getByRole("heading", { name: "When and for how long?" })).toBeInTheDocument();
  });
});
