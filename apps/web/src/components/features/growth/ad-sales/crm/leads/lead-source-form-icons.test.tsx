import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { LeadSourceForm } from "./lead-source-form";

vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ setProgress: vi.fn() }),
}));

describe("lead source form select icons", () => {
  it("renders option icons in the shared Select and keeps the selected value", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <LeadSourceForm workspace="w" onClose={() => {}} />
      </QueryClientProvider>,
    );
    const trigger = screen.getAllByRole("button").find((b) => b.getAttribute("aria-haspopup") === "listbox")!;
    await userEvent.click(trigger);
    const option = (await screen.findAllByRole("option")).find((o) => /manual|ручн/i.test(o.textContent ?? ""))!;
    expect(option.textContent).toContain("📥");
    await userEvent.click(option);
    expect(screen.getAllByRole("button").some((b) => /manual|ручн/i.test(b.textContent ?? ""))).toBe(true);
  });
});
