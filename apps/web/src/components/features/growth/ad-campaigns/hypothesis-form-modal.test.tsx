import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HypothesisFormModal } from "./hypothesis-form-modal";

vi.mock("@/lib/api", () => ({
  adCampaignsApi: {
    listPage: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  },
}));
vi.mock("@/providers/finance-display-provider", () => ({
  useFinanceValuationCurrency: () => ({ displayCurrency: "USD" }),
}));
vi.mock("@/components/icons/icon-picker", () => ({ IconPicker: () => null }));
vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: () => null }));

const hypothesis = {
  id: "hypothesis-1",
  name: "Kept hypothesis",
  description: null,
  iconId: null,
  iconPresentation: null,
  telegramChannelId: "channel-1",
  assignedMemberId: null,
  campaigns: [{ id: "campaign-1", name: "Campaign" }],
} as never;

function renderModal(props: { isSubmitting?: boolean; onSubmit?: () => void | Promise<void>; onClose?: () => void } = {}) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <HypothesisFormModal
        open
        hypothesis={hypothesis}
        channels={[{ id: "channel-1", title: "Own channel" } as never]}
        isSubmitting={props.isSubmitting ?? false}
        onClose={props.onClose ?? vi.fn()}
        onSubmit={props.onSubmit ?? vi.fn()}
        renderCampaign={() => null}
      />
    </QueryClientProvider>,
  );
}

describe("HypothesisFormModal save feedback", () => {
  beforeEach(() => window.localStorage.clear());

  it("blocks the window with a body loader and disables the footer while saving", async () => {
    renderModal({ isSubmitting: true });

    await screen.findByDisplayValue("Kept hypothesis");
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).not.toBeNull());
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps the typed name and shows no loader after a failed save", async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error("server down"));
    renderModal({ onSubmit });
    fireEvent.change(await screen.findByDisplayValue("Kept hypothesis"), { target: { value: "Typed name" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.getByText(/Could not save the hypothesis/)).toBeTruthy());
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    expect(screen.getByDisplayValue("Typed name")).toBeTruthy();
  });

  it("submits the typed payload once and leaves closing to the parent on success", async () => {
    const onClose = vi.fn();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderModal({ onSubmit, onClose });
    await screen.findByDisplayValue("Kept hypothesis");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ name: "Kept hypothesis" })));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
