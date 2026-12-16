import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CrmContact } from "@telegram-system/shared";
import { afterEach, expect, it, vi } from "vitest";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { CrmCreateClientDialog } from "./crm-create-client-dialog";

function setup() {
  const client = new QueryClient();
  const close = vi.fn();
  render(<QueryClientProvider client={client}>
    <CrmCreateClientDialog open onClose={close} canEditAll={false} />
  </QueryClientProvider>);
  return { client, close, user: userEvent.setup() };
}

afterEach(() => vi.restoreAllMocks());

it("creates a contact using the primary Telegram channel and refreshes contact lists", async () => {
  const create = vi.spyOn(telegramCrmApi, "createContact").mockResolvedValue({ id: "new-contact" } as CrmContact);
  const { client, close, user } = setup();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  expect(screen.getByRole("button", { name: "Add client" })).toBeDisabled();

  await user.type(screen.getByRole("textbox", { name: "Client name" }), " New contact ");
  await user.type(screen.getByRole("textbox", { name: "Contact channel link" }), " public_user ");
  await user.click(screen.getByRole("button", { name: "Add client" }));

  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(create).toHaveBeenCalledExactlyOnceWith({
    displayName: "New contact", telegramUsername: "public_user",
    phone: null, email: null, website: null, description: null,
  });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: telegramCrmKeys.contactLists() });
});

it("keeps the entered contact and displays the retryable form after an API failure", async () => {
  vi.spyOn(telegramCrmApi, "createContact").mockRejectedValue(new Error("Request failed"));
  const { close, user } = setup();
  const name = screen.getByRole("textbox", { name: "Client name" });
  await user.type(name, "New contact");
  await user.click(screen.getByRole("button", { name: "Add client" }));
  expect(await screen.findByText("Client could not be created.")).toBeInTheDocument();
  expect(name).toHaveValue("New contact");
  expect(screen.getByRole("button", { name: "Add client" })).toBeEnabled();
  expect(close).not.toHaveBeenCalled();
});

it("shows the modal-body loader and disables the form while creating, without a Processing toast", async () => {
  let finish!: (contact: CrmContact) => void;
  vi.spyOn(telegramCrmApi, "createContact").mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const { close, user } = setup();
  await user.type(screen.getByRole("textbox", { name: "Client name" }), "Pending");
  await user.click(screen.getByRole("button", { name: "Add client" }));
  expect(await screen.findByRole("status", { name: "Processing" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Add client" })).toBeDisabled();
  expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");
  finish({ id: "c1" } as CrmContact);
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
});

it("has no loader after a failure and keeps the window open", async () => {
  vi.spyOn(telegramCrmApi, "createContact").mockRejectedValue(new Error("Request failed"));
  const { close, user } = setup();
  await user.type(screen.getByRole("textbox", { name: "Client name" }), "Keep me");
  await user.click(screen.getByRole("button", { name: "Add client" }));
  await screen.findByText("Client could not be created.");
  expect(screen.queryByRole("status", { name: "Processing" })).not.toBeInTheDocument();
  expect(close).not.toHaveBeenCalled();
});
