import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { FormField } from "@/components/ui/primitives";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { TelegramTextEditor } from "./telegram-text-editor";

vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api")>(),
  authApi: { me: async () => ({ user: {} }) },
}));

it("names the text after its field, and the panels over it after themselves", async () => {
  const user = userEvent.setup();
  render(<QueryClientProvider client={new QueryClient()}>
    <FormField label="Text" required error="Enter the text">
      <TelegramTextEditor value="" onChange={vi.fn()} channelId="channel-1" enableInternalPostLinks availableInternalPosts={[]} />
    </FormField>
  </QueryClientProvider>);
  const text = screen.getByRole("textbox", { name: "Text" });
  expect(text).toBeRequired();
  expect(text).toHaveAccessibleDescription("Enter the text");

  await user.click(screen.getByRole("button", { name: "Insert link" }));
  const search = screen.getByRole("searchbox", { name: /^Search managed posts/ });
  expect(search).toBeValid();
  expect(search).not.toBeRequired();

  await user.click(screen.getByRole("button", { name: "Quote" }));
  await user.click(await screen.findByRole("menuitem", { name: "Pull quote with author" }));
  expect(screen.getByRole("textbox", { name: "Author name" })).toBeValid();
});
