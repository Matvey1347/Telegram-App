import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ToastProvider } from "@/providers/toast-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import { GroupFormModal } from "./managed-post-group-form-modal";

vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: "v2", theme: "light" } }),
}));
vi.mock("@/components/icons/icon-picker", () => ({
  IconPicker: ({ buttonLabel }: { buttonLabel: string }) => <button type="button">{buttonLabel}</button>,
}));

it("names the title and description fields in the group form", () => {
  renderWithI18n(<QueryClientProvider client={new QueryClient()}><ToastProvider>
    <GroupFormModal value="new" channelId="channel" onClose={vi.fn()} onSaved={vi.fn()} />
  </ToastProvider></QueryClientProvider>);
  expect(screen.getByRole("textbox", { name: /title/i })).toBeRequired();
  expect(screen.getByRole("textbox", { name: /description/i })).toBeVisible();
});
