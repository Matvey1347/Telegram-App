import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { BackgroundModalProvider } from "@/providers/background-modal-provider";
import { AdSaleCreateWindow } from "./ad-sale-create-window";
import { AdSalesCheckoutDialogs } from "./ad-sales-checkout-dialogs";

const ok = vi.hoisted(() => () => vi.fn().mockResolvedValue([]));
vi.mock("@/lib/api", () => ({
  authApi: { me: ok() },
  currenciesApi: { getSettings: ok() },
  accountsApi: { list: ok() },
  telegramChannelsApi: { select: ok() },
  telegramChannelNetworksApi: { list: ok() },
  telegramSystemBotApi: { connection: ok() },
  telegramAdSalesApi: { listProductsByChannels: ok() },
}));
vi.mock("@/providers/workspace-jobs-provider", () => ({ useWorkspaceJobs: () => ({}) }));
vi.mock("@/hooks/use-modal-action", () => ({ useModalAction: () => ({ pending: false, run: vi.fn() }) }));
vi.mock("./ad-sale-modal", () => ({
  AdSaleModal: ({ open }: { open: boolean }) => open ? <input aria-label="Client" /> : null,
}));

/** The sales page keeps its own window mounted, closed, and renders again, e.g. on returning to the tab. */
function SalesPage() {
  const [renders, setRenders] = useState(0);
  const unused = () => undefined;
  return <>
    <button type="button" onClick={() => setRenders(renders + 1)}>Refresh page</button>
    <AdSalesCheckoutDialogs
      adSaleModalOpen={false} setAdSaleModalOpen={unused} accounts={[]} channels={[]} networks={[]} productsByChannelId={{}}
      settings={undefined} workspaceTimezone="UTC" adSaleSeedSlot={null} submitAdSale={async () => undefined as never} submitting={false}
    />
  </>;
}

describe("«Продал рекламу» over the sales page", () => {
  it("keeps what was typed when the page under it renders its closed window again", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <BackgroundModalProvider>
          <SalesPage />
          <AdSaleCreateWindow slot={null} onClose={vi.fn()} />
        </BackgroundModalProvider>
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Client" }), { target: { value: "Anna" } });
    fireEvent.click(screen.getByRole("button", { name: "Refresh page" }));
    expect(screen.getByRole("textbox", { name: "Client" })).toHaveValue("Anna");
  });
});
