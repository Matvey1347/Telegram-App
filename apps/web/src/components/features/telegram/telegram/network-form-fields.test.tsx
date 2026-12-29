import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NetworkFormModal } from "./telegram-channels-networks-panel";

vi.mock("@/components/icons/icon-picker", () => ({ IconPicker: ({ onChange, onPendingChange, disabled }: { onChange: (id: string) => void; onPendingChange?: (pending: boolean) => void; disabled?: boolean }) => <>
  <button type="button" disabled={disabled} onClick={() => onPendingChange?.(true)}>Choose emoji</button>
  <button type="button" onClick={() => { onChange("new-icon"); onPendingChange?.(false); }}>Finish emoji</button>
</> }));

describe("network fields in v2", () => {
  it("associates a missing-name error with the name field", () => {
    render(<NetworkFormModal v2 open network={null} channels={[]} isSubmitting={false} onClose={vi.fn()} onSubmit={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Name is required.");
  });
  it("keeps the system network exclusion payload", () => {
    const save = vi.fn();
    const network = { id: "all", isSystem: true, excludedTelegramChannelIds: [] } as never;
    render(<NetworkFormModal v2 open network={network} channels={[]} isSubmitting={false} onClose={vi.fn()} onSubmit={save} />);
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
    expect(screen.getByRole("button", { name: "Channels excluded from All" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(save).toHaveBeenCalledWith({ excludedTelegramChannelIds: [] });
  });
  it("keeps emoji and name together and waits for selection before saving", () => {
    const save = vi.fn();
    const channels = [{ id: "a", title: "First" }, { id: "b", title: "Second" }] as never[];
    render(<NetworkFormModal v2 open network={null} channels={channels} isSubmitting={false} onClose={vi.fn()} onSubmit={save} />);
    const name = screen.getByRole("textbox", { name: "Name" });
    const emoji = screen.getByRole("button", { name: "Choose emoji" });
    expect(emoji.closest(".nx-icon-name-field")).toContainElement(name);
    expect(document.querySelector('fieldset legend[data-label="Channels"]')).toBeInTheDocument();
    fireEvent.change(name, { target: { value: "Network" } });
    fireEvent.click(screen.getByRole("button", { name: "Channels" }));
    fireEvent.click(screen.getByRole("button", { name: /First/ }));
    fireEvent.click(screen.getByRole("button", { name: /Second/ }));
    fireEvent.click(emoji);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Finish emoji" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ name: "Network", iconId: "new-icon", telegramChannelIds: ["a", "b"] }));
  });
});
