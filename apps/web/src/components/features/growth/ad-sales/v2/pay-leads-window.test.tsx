import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { PayLeadsWindow } from "./pay-leads-window";

vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ locale: "en", t: (key: string) => key }),
  useOptionalI18n: () => undefined,
}));
vi.mock("../use-pay-client-leads", () => ({
  usePayClientLeads: () => ({
    currency: "UAH", clients: [], deals: [], unpaid: [], summary: { chosen: [] },
    drafts: { pendingDrafts: [] }, failed: false, loading: false,
  }),
}));

it("shows only the empty message and a way to dismiss it when there are no leads deals", () => {
  render(<PayLeadsWindow channels={[]} onClose={vi.fn()} />);
  expect(screen.getByRole("status")).toHaveTextContent("newSale.pay.noDeals");
  expect(screen.queryByRole("button", { name: "newSale.pay.submit" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
});
