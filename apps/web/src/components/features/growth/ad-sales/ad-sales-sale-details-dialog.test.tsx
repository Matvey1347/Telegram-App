import { QueryClient } from "@tanstack/react-query";
import { act, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { AdSalesSaleDetailsDialog } from "./ad-sales-sale-details-dialog";

type ModalProps = {
  onSave: (sale: unknown, draft: unknown) => Promise<void>;
  onDeletePayment: (sale: unknown, id: string, options: unknown) => Promise<void>;
};
const captured: { props?: ModalProps } = {};

vi.mock("./ad-sales-sale-details-modal", () => ({
  SaleDetailsModal: (props: ModalProps) => {
    captured.props = props;
    return null;
  },
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  telegramAdSalesApi: { saveSaleWorkflow: vi.fn(), deletePayment: vi.fn() },
}));

import { telegramAdSalesApi } from "@/lib/api";

const sale = { id: "sale-1", placements: [{ telegramChannelId: "c1" }], payments: [], returnType: "UNSPECIFIED" };
const draft = { returnType: "UNSPECIFIED", buyerContact: "", advertiserId: null, placements: [], payments: [] };

function mount() {
  renderWithProviders(
    <AdSalesSaleDetailsDialog
      selectedSale={sale as never}
      selectedSaleId="sale-1"
      setSelectedSaleId={vi.fn()}
      accounts={[]}
      channels={[]}
      productsByChannelId={{}}
      settings={undefined}
      rates={undefined}
      queryClient={new QueryClient()}
      setPostEditorPlacement={vi.fn()}
      setPostTitle={vi.fn()}
      setPostText={vi.fn()}
      setPostImages={vi.fn()}
      refreshSaleAfterMutation={vi.fn().mockResolvedValue(undefined)}
    />,
  );
}

describe("AdSalesSaleDetailsDialog feedback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows one success alert and no loading toast when the deal saves", async () => {
    vi.mocked(telegramAdSalesApi.saveSaleWorkflow).mockResolvedValue({ ...sale, placements: [] } as never);
    mount();
    await act(async () => { await captured.props!.onSave(sale, draft); });
    expect(screen.getByText("Deal changes saved.")).toBeInTheDocument();
    expect(screen.queryByText(/Saving deal changes|Processing/i)).toBeNull();
  });

  it("shows one error alert and rethrows so the deal stays open when saving fails", async () => {
    vi.mocked(telegramAdSalesApi.saveSaleWorkflow).mockRejectedValue(new Error("Server rejected the save"));
    mount();
    await act(async () => {
      await expect(captured.props!.onSave(sale, draft)).rejects.toThrow("Server rejected the save");
    });
    await waitFor(() => expect(screen.getByText("Server rejected the save")).toBeInTheDocument());
    expect(screen.queryByText(/Saving deal changes|Processing/i)).toBeNull();
  });

  it("alerts once and rethrows when deleting the finance transaction fails", async () => {
    vi.mocked(telegramAdSalesApi.deletePayment).mockRejectedValue(new Error("Ledger is locked"));
    mount();
    await act(async () => {
      await expect(captured.props!.onDeletePayment(sale, "p1", {})).rejects.toThrow("Ledger is locked");
    });
    expect(screen.getByText("Ledger is locked")).toBeInTheDocument();
  });
});
