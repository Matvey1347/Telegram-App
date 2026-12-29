import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType } from "react";
import { GroshlyApp } from "@finance-web/groshly/main";
import { initial } from "@finance-web/groshly/data";

const TestApp = GroshlyApp as ComponentType<{
  initialData: ReturnType<typeof initial>;
  previewScreen: string;
  financeLocale: string;
  onArchiveEntity: (input: { kind: string; id: string; restore: boolean }) => Promise<unknown>;
}>;

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
});
afterEach(() => vi.unstubAllGlobals());

describe("account import conflicts", () => {
  it.each([false, true])("explains the import when restore=%s", async (restore) => {
    const data = initial();
    data.onboarded = true;
    data.lang = "en";
    data.accounts = [{ id: "account", name: "My account", emoji: "💳", balance: 5, currency: "USD", ...(restore ? { archivedAt: "2026-01-01" } : {}) }];
    const action = vi.fn().mockRejectedValue({ isAxiosError: true, response: { status: 409, data: { code: "FINANCE_IMPORT_IN_PROGRESS" } } });
    render(<TestApp initialData={data} previewScreen="accounts" financeLocale="en" onArchiveEntity={action} />);
    fireEvent.click(screen.getByRole("button", { name: /My account/ }));
    if (!restore) fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    fireEvent.click(screen.getByRole("button", { name: restore ? "Restore account" : "Archive account" }));
    expect(await screen.findByText("Import is in progress. Please try again in a minute.")).toBeInTheDocument();
    expect(action).toHaveBeenCalledWith({ kind: "account", id: "account", restore });
  });
});
