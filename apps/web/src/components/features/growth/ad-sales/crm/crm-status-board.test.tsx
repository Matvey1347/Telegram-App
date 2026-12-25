import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CrmContactListItem } from "@telegram-system/shared";
import { CrmStatusBoard } from "./crm-status-board";

describe("CrmStatusBoard in the classic design", () => {
  it("has no «Заливы» column and still shows such a client", () => {
    const contact = { id: "c1", workspaceId: "w", manualSalesStatus: "LEADS" } as CrmContactListItem;
    render(<QueryClientProvider client={new QueryClient()}>
      <CrmStatusBoard contacts={[contact]} canSend={false} canMove={() => false} renderCard={() => <p>Дима</p>} />
    </QueryClientProvider>);
    expect(screen.getAllByRole("region")).toHaveLength(8);
    const none = screen.getByRole("region", { name: /No status|Без статуса/ });
    expect(within(none).getByText("Дима")).toBeInTheDocument();
  });
});
