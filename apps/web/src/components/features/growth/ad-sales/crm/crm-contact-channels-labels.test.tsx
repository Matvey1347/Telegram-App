import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CrmContactChannels } from "./crm-contact-channels";

vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: "v2", theme: "light" } }),
}));
vi.mock("@/lib/api", () => ({
  authApi: { me: vi.fn().mockResolvedValue({ workspace: { id: "workspace" } }) },
  telegramAdSalesApi: {},
}));

it("keeps contact channel and link labels visible while entering a profile", () => {
  render(<QueryClientProvider client={new QueryClient()}>
    <CrmContactChannels contactId="contact" canEdit initialChannels={[]} />
  </QueryClientProvider>);
  const input = screen.getByRole("textbox", { name: "Contact channel link" });
  fireEvent.change(input, { target: { value: "example" } });
  expect(screen.getByText("Contact channel")).toBeVisible();
  expect(screen.getByText("Contact channel link")).toBeVisible();
  expect(input).toHaveValue("example");
});
