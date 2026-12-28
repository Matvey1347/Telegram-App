import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CrmContactListItem } from "@telegram-system/shared";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { CrmStatusBoard } from "./crm-status-board";

describe("CrmStatusBoard in the classic design", () => {
  it("keeps a shared client in its column and explains the refusal", async () => {
    vi.spyOn(telegramCrmApi, "updateContact").mockRejectedValue({ response: { data: { code: "CRM_SHARED_CONTACT" } } });
    const contact = { id: "c1", workspaceId: "w", manualSalesStatus: null } as CrmContactListItem;
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <CrmStatusBoard contacts={[contact]} canSend={false} canMove={() => true} renderCard={(_contact, move) => <button onClick={() => move?.("VP")}>Move</button>} />
    </QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(await screen.findByText(/several people|несколько людей/i)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: /No status|Без статуса/ })).getByRole("button", { name: "Move" })).toBeInTheDocument();
  });

  it("updates a single-person client normally", async () => {
    const contact = { id: "c1", workspaceId: "w", manualSalesStatus: null } as CrmContactListItem;
    const request = vi.spyOn(telegramCrmApi, "updateContact").mockResolvedValue({ ...contact, manualSalesStatus: "VP" } as never);
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <CrmStatusBoard contacts={[contact]} canSend={false} canMove={() => true} renderCard={(_contact, move) => <button onClick={() => move?.("VP")}>Move</button>} />
    </QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("c1", { manualSalesStatus: "VP" }));
  });
  it("has no «Заливы» column and still shows such a client", () => {
    const contact = { id: "c1", workspaceId: "w", manualSalesStatus: "LEADS" } as CrmContactListItem;
    render(<QueryClientProvider client={new QueryClient()}>
      <CrmStatusBoard contacts={[contact]} canSend={false} canMove={() => false} renderCard={() => <p>Дима</p>} />
    </QueryClientProvider>);
    expect(screen.getAllByRole("region")).toHaveLength(7);
    const none = screen.getByRole("region", { name: /No status|Без статуса/ });
    expect(within(none).getByText("Дима")).toBeInTheDocument();
  });
});
