import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
import { telegramAdSalesApi } from "@/lib/api";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import "@/components/ui/v2/dialog-test";
import { SaleDetailsModal } from "../ad-sales-sale-details-modal";

// The scenarios of the old v2 deal card (#2077), on the window that replaced it.
vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales" }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("./use-deal-overlaps", () => ({ useDealOverlaps: () => new Map() }));
vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: ({ value, onChange }: { value: string; onChange: (id: string) => void }) =>
  <select aria-label="Seller" value={value} onChange={(event) => onChange(event.target.value)}><option value="">none</option><option value="m1">Mia</option><option value="m2">Sam</option></select> }));
vi.mock("@/lib/api", async (original) => {
  const api = await original<typeof import("@/lib/api")>();
  return { ...api, workspaceMembersApi: { ...api.workspaceMembersApi, select: async () => [{ id: "m1", user: { name: "Mia" } }, { id: "m2", user: { name: "Sam" } }] } };
});

type Props = React.ComponentProps<typeof SaleDetailsModal>;
const deal = (extra: object = {}) => ({
  id: "d", advertiserId: "a", advertiserName: "Ann", advertiserNameSnapshot: "Ann", status: "DRAFT", origin: "DIRECT", settlementCurrency: "USD", updatedAt: "1",
  totalAgreedAmount: "10", totalPaidAmount: "0", outstandingAmount: "10", payments: [], sellerMemberId: "m1", sellerMember: { id: "m1", name: "Mia" },
  placements: [{ id: "p", telegramChannelId: "c", scheduledAt: "2030-03-01T10:00:00.000Z", timezone: "UTC", updatedAt: "1", status: "DRAFT",
    agreedPrice: "10", recommendedPrice: "10", minimumPrice: "0", paidAllocatedAmount: "0", currency: "USD" }],
  ...extra,
}) as unknown as TelegramAdSale;
const saved = deal({ advertiserId: "b", advertiserName: "Bob", advertiserNameSnapshot: "Bob", updatedAt: "2", sellerMemberId: "m2", sellerMember: { id: "m2", name: "Sam" } });

let props: Props;
const open = (sale: TelegramAdSale) => {
  props.sale = sale;
  const client = new QueryClient();
  const tree = () => <AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}><I18nProvider initialLocale="en">
    <QueryClientProvider client={client}><ToastProvider><SaleDetailsModal {...props} /></ToastProvider></QueryClientProvider></I18nProvider></AppearanceProvider>;
  const view = render(tree());
  return { ...view, update: (next: Partial<Props>) => { Object.assign(props, next); view.rerender(tree()); } };
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const back = () => press("Back");
const card = () => screen.getByRole("region", { name: "Client" });
/** With one placement «When» opens it at once. */
const openPlacementAndReturn = () => { press("Edit: When"); expect(screen.getByLabelText("Time")).toBeInTheDocument(); back(); };
const pickBobAndSam = async () => {
  press("Edit: Client");
  fireEvent.click(await screen.findByRole("radio", { name: /Bob/ }));
  fireEvent.change(screen.getByLabelText("Seller"), { target: { value: "m2" } });
};

beforeEach(() => {
  vi.spyOn(telegramAdSalesApi, "listAdvertisers").mockResolvedValue({ items: [{ id: "b", displayName: "Bob", telegramUsername: null, totalSalesCount: 0 }] } as never);
  props = { open: true, sale: deal(), onClose: vi.fn(), accounts: [], channels: [{ id: "c", title: "Alpha" }] as never, productsByChannelId: {},
    settings: undefined, rates: undefined, onSave: vi.fn(async () => undefined), onAction: vi.fn(async () => undefined), onSearchAdvertisers: vi.fn(async () => []) };
});
afterEach(async () => {
  cleanup();
  await waitFor(() => expect((window.history.state as { nxUnsavedDeal?: boolean } | null)?.nxUnsavedDeal).toBeUndefined());
});

describe("v2 deal draft", () => {
  it("keeps the picked client and seller across a visit to a placement", async () => {
    open(deal());
    await pickBobAndSam();
    back();
    openPlacementAndReturn();
    expect(card()).toHaveTextContent("Bob");
    expect(card()).not.toHaveTextContent("Ann");
    await waitFor(() => expect(card()).toHaveTextContent("Sam"));
    press("Edit: Client");
    expect(screen.getByRole("textbox", { name: "Client" })).toHaveValue("Bob");
    expect(screen.getByLabelText("Seller")).toHaveValue("m2");
    press("Save changes");
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ advertiserId: "b", sellerMemberId: "m2" }), expect.anything()));
  });

  it("says there is no client once it is cleared, also after a placement", () => {
    open(deal());
    press("Edit: Client");
    fireEvent.change(screen.getByRole("textbox", { name: "Client" }), { target: { value: "" } });
    back();
    openPlacementAndReturn();
    expect(card()).toHaveTextContent("Direct sale");
    expect(card()).not.toHaveTextContent("Ann");
  });

  it("shows the saved client and seller after the save and when the deal is opened again", async () => {
    const view = open(deal());
    // The dialog hands over the saved deal as soon as the save is through.
    props.onSave = vi.fn(async () => view.update({ sale: saved }));
    view.update({});
    await pickBobAndSam();
    press("Save changes");
    await waitFor(() => expect(props.onSave).toHaveBeenCalled());
    await waitFor(() => expect(card()).toHaveTextContent(/Bob.*Sam/));
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    view.unmount();
    open(saved);
    await waitFor(() => expect(card()).toHaveTextContent(/Bob.*Sam/));
    expect(card()).not.toHaveTextContent("Ann");
  });
});
