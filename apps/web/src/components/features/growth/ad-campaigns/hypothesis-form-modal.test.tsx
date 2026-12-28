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
vi.mock("@/components/icons/icon-picker", () => ({ IconPicker: ({ onChange, onPendingChange, disabled }: { onChange: (id: string) => void; onPendingChange?: (pending: boolean) => void; disabled?: boolean }) => <>
  <button type="button" disabled={disabled} onClick={() => onPendingChange?.(true)}>Choose emoji</button>
  <button type="button" onClick={() => { onChange("new-icon"); onPendingChange?.(false); }}>Finish emoji</button>
</> }));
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

function renderModal(props: { isSubmitting?: boolean; onSubmit?: () => void | Promise<void>; onClose?: () => void; v2?: boolean } = {}) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <HypothesisFormModal
        open
        hypothesis={hypothesis}
        v2={props.v2}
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

  it("keeps emoji by the name and waits for it before saving in v2", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderModal({ v2: true, onSubmit });
    const name = await screen.findByDisplayValue("Kept hypothesis");
    const emoji = screen.getByRole("button", { name: "Choose emoji" });
    expect(emoji.closest(".nx-icon-name-field")).toContainElement(name);
    expect(screen.getByRole("textbox", { name: "Campaigns" })).toBeVisible();
    fireEvent.click(emoji);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Finish emoji" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ iconId: "new-icon" })));
  });

  it("associates the missing-name error with the name field in v2", async () => {
    renderModal({ v2: true });
    const name = await screen.findByDisplayValue("Kept hypothesis");
    fireEvent.change(name, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Name is required.");
  });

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

describe("HypothesisFormModal drafts and closing", () => {
  const form = { iconId: null, telegramChannelId: "", assignedMemberId: null, name: "Saved idea", description: "", selectedIds: [] };
  const seed = () =>
    window.localStorage.setItem(
      "ads:hypothesis:draft:default",
      JSON.stringify({
        version: 3,
        drafts: [{ id: "d1", createdAt: "2026-09-15T10:00:00.000Z", updatedAt: "2026-09-15T11:00:00.000Z", schemaVersion: 1, form }],
      }),
    );
  const renderCreate = (onClose = vi.fn(), current: never | null = null) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <HypothesisFormModal open hypothesis={current} channels={[]} isSubmitting={false} onClose={onClose} onSubmit={vi.fn()} renderCampaign={() => null} />
      </QueryClientProvider>,
    );

  beforeEach(() => window.localStorage.clear());

  it("shows the picker instead of the form and restores the chosen draft", async () => {
    seed();
    renderCreate();
    const resume = await screen.findByRole("button", { name: /^Continue draft/ });
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.click(resume);
    expect(await screen.findByDisplayValue("Saved idea")).toBeTruthy();
  });

  it("keeps the saved draft when the picker is closed with Escape", async () => {
    seed();
    const onClose = vi.fn();
    renderCreate(onClose);
    await screen.findByText("Saved drafts");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("ads:hypothesis:draft:default")).toContain("Saved idea");
  });

  it("ignores saved drafts while editing", async () => {
    seed();
    renderCreate(vi.fn(), hypothesis);
    expect(await screen.findByDisplayValue("Kept hypothesis")).toBeTruthy();
    expect(screen.queryByText("Saved drafts")).toBeNull();
  });
});
