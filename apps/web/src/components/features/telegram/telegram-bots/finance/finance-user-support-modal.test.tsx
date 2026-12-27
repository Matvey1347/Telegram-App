import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { botBillingApi } from "@/lib/features/finance/bot-billing-api";
import { UserSupportModal } from "./finance-subscribers-section";

vi.mock("@/lib/features/finance/bot-billing-api", () => ({
  botBillingApi: {
    plans: vi.fn(),
    grant: vi.fn(),
    updateUserProfile: vi.fn(),
  },
}));

const user = {
  id: "u1",
  username: "tester",
  firstName: "T",
  profile: { locale: "en", defaultCurrency: "UAH", timezone: "Europe/Warsaw" },
} as never;

function renderModal(onClose = vi.fn(), selectedUser = user) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <UserSupportModal botId="b1" user={selectedUser} onClose={onClose} />
    </QueryClientProvider>,
  );
  return onClose;
}

describe("Finance user support modal save UX", () => {
  it("shows a lifetime gift and prevents another gift", async () => {
    renderModal(vi.fn(), { ...user as object, lifetimeGift: { status: "ACTIVE", source: "GIFT", currentPeriodEnd: null, plan: { name: "Ultimate" } } } as never);
    expect(await screen.findByText(/Ultimate.*lifetime gift/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Gift access" })).toBeDisabled();
  });
  it("explains a lifetime gift found after the modal opened", async () => {
    vi.mocked(botBillingApi.grant).mockRejectedValueOnce({ response: { data: { code: "LIFETIME_GIFT_EXISTS" } } });
    renderModal();
    fireEvent.click(await screen.findByText("Select plan"));
    fireEvent.click(await screen.findByRole("option", { name: "Pro" }));
    fireEvent.click(screen.getByRole("button", { name: "Gift access" }));
    expect(await screen.findByText(/already has an active lifetime gift/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Gift access" })).toBeDisabled();
  });
  beforeEach(() => {
    vi.mocked(botBillingApi.plans).mockResolvedValue([{ id: "p1", name: "Pro", isActive: true }] as never);
    vi.mocked(botBillingApi.updateUserProfile).mockReset();
  });

  it("closes after a successful profile save", async () => {
    vi.mocked(botBillingApi.updateUserProfile).mockResolvedValue({} as never);
    const onClose = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("stays open without a loader after a failed save", async () => {
    vi.mocked(botBillingApi.updateUserProfile).mockRejectedValue(new Error("boom"));
    const onClose = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await screen.findByText(/Could not update the profile/);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("actions live in the footer; pending shows the loader and disables the footer", async () => {
    vi.mocked(botBillingApi.updateUserProfile).mockReturnValue(new Promise(() => undefined) as never);
    renderModal();
    const save = screen.getByRole("button", { name: "Save profile" });
    expect(save.closest("footer")).not.toBeNull();
    fireEvent.click(save);
    await screen.findByRole("status");
    expect(screen.getByRole("button", { name: "Save profile" }).closest("fieldset[disabled]")).not.toBeNull();
    expect(screen.queryByText(/Processing/)).toBeNull();
  });

  it("gift access: success closes, failure keeps the window and chosen plan", async () => {
    vi.mocked(botBillingApi.grant).mockRejectedValueOnce(new Error("no")).mockResolvedValueOnce({} as never);
    const onClose = renderModal();
    await waitFor(() => expect(botBillingApi.plans).toHaveBeenCalled());
    fireEvent.click(await screen.findByText("Select plan"));
    fireEvent.click(await screen.findByRole("option", { name: "Pro" }));
    fireEvent.click(screen.getByRole("button", { name: "Gift access" }));
    await screen.findByText(/Could not grant access/);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("Pro")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Gift access" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});
