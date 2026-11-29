import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { globalSearchApi } from "@/lib/api";
import { GlobalSearchButton } from "./global-search-box";

vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

it("opens and focuses search on demand and restores focus when dismissed", async () => {
  const search = vi.spyOn(globalSearchApi, "search").mockResolvedValueOnce([]);
  render(<QueryClientProvider client={new QueryClient()}><GlobalSearchButton /></QueryClientProvider>);
  const button = screen.getByRole("button", { name: "navigation.searchEverything" });
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(search).not.toHaveBeenCalled();
  fireEvent.click(button);
  const field = screen.getByRole("textbox", { name: "navigation.searchEverything" });
  expect(field).toHaveFocus();
  fireEvent.change(field, { target: { value: "campaign" } });
  expect(await screen.findByText("common.noResults")).toBeVisible();
  expect(search).toHaveBeenCalledWith("campaign");
  fireEvent.keyDown(field, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(button).toHaveFocus();
});
