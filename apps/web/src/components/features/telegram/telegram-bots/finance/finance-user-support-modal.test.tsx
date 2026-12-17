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

function renderModal(onClose = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <UserSupportModal botId="b1" user={user} onClose={onClose} />
    </QueryClientProvider>,
  );
  return onClose;
}

describe("Finance user support modal save UX", () => {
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
});
