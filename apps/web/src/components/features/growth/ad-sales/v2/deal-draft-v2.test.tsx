import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
import { workspaceMembersApi } from "@/lib/api";
import { ToastProvider } from "@/providers/toast-provider";
import { SaleDetailsModal } from "../ad-sales-sale-details-modal";

vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => true }));
vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: ({ onChange }: { onChange: (id: string) => void }) =>
  <button type="button" onClick={() => onChange("m2")}>Pick Sam</button> }));
vi.mock("@/components/features/growth/crm/crm-client-field", () => ({
  CrmClientField: ({ onSelect, onContactChange, selectedClient }: {
    onSelect: (advertiser: unknown) => void; onContactChange: (value: string) => void; selectedClient: { displayName: string } | null;
  }) => <div>
    <p data-testid="field-client">{selectedClient?.displayName}</p>
    <button type="button" onClick={() => onSelect({ id: "b", displayName: "Bob" })}>Pick Bob</button>
    <button type="button" onClick={() => { onSelect(null); onContactChange(""); }}>Clear client</button>
  </div>,
}));

const deal = (extra: object = {}) => ({
  id: "d", advertiserId: "a", advertiserName: "Ann", status: "DRAFT", origin: null, settlementCurrency: "USD",
  totalAgreedAmount: "10", totalPaidAmount: "0", outstandingAmount: "10", payments: [],
  sellerMemberId: "m1", sellerMember: { id: "m1", name: "Mia" },
  placements: [{ id: "p", telegramChannelId: "c", scheduledAt: "2026-03-01T10:00:00.000Z", timezone: "UTC",
    status: "DRAFT", agreedPrice: "10", paidAllocatedAmount: "0", currency: "USD" }],
  ...extra,
}) as unknown as TelegramAdSale;

const onSave = vi.fn(async () => undefined);
const modal = (sale: TelegramAdSale) => <QueryClientProvider client={client}><ToastProvider>
  <SaleDetailsModal open onClose={vi.fn()} sale={sale} accounts={[]} channels={[{ id: "c", title: "Alpha" } as never]}
    productsByChannelId={{}} settings={undefined} rates={undefined} onSave={onSave} onAction={vi.fn()} />
</ToastProvider></QueryClientProvider>;
const client = new QueryClient();
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const openPlacementAndReturn = () => { press("Edit placement Alpha"); press("Back to deal"); };
const clientRow = () => screen.getByRole("button", { name: /^Client:/ });

describe("v2 deal draft", () => {
  beforeEach(() => {
    onSave.mockClear();
    vi.spyOn(workspaceMembersApi, "select").mockResolvedValue([{ id: "m2", user: { name: "Sam" } }] as never);
  });

  it("keeps the picked client and seller across a visit to a placement", async () => {
    render(modal(deal()));
    press(/^Client: Ann/);
    press("Pick Bob");
    press("Pick Sam");
    press("Back to the deal");
    openPlacementAndReturn();
    expect(screen.getByRole("heading", { level: 3, name: "Bob" })).toBeInTheDocument();
    await waitFor(() => expect(clientRow()).toHaveTextContent("Sam"));
    fireEvent.click(clientRow());
    expect(screen.getByTestId("field-client")).toHaveTextContent("Bob");
    press("Save changes");
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.anything(),
      expect.objectContaining({ advertiserId: "b", sellerMemberId: "m2" })));
  });

  it("says there is no client once it is cleared, also after a placement", () => {
    render(modal(deal()));
    press(/^Client: Ann/);
    press("Clear client");
    press("Back to the deal");
    openPlacementAndReturn();
    expect(screen.getByRole("heading", { level: 3, name: "No client" })).toBeInTheDocument();
  });

  it("shows the saved client and seller when the saved deal is opened again", async () => {
    const view = render(modal(deal()));
    press(/^Client: Ann/);
    press("Pick Bob");
    press("Pick Sam");
    press("Save changes");
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    view.unmount(); // the dialog closes after a save; the deal is then opened anew
    render(modal(deal({ advertiserId: "b", advertiserName: "Bob", updatedAt: "2026-03-02",
      sellerMemberId: "m2", sellerMember: { id: "m2", name: "Sam" } })));
    await waitFor(() => expect(screen.getByRole("heading", { level: 3, name: "Bob" })).toBeInTheDocument());
    expect(clientRow()).toHaveTextContent("Sam");
  });
});
