import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CrmEmojiPicker } from "./crm-emoji-panel";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  iconsApi: { list: vi.fn().mockResolvedValue([]) },
  telegramChannelsApi: { customEmojiPacks: vi.fn().mockRejectedValue(new Error("offline")) },
}));

function picker(props: Parameters<typeof CrmEmojiPicker>[0]) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CrmEmojiPicker {...props} />
  </QueryClientProvider>);
}

describe("CRM emoji picker", () => {
  it("opens the standard picker for the composer and closes on Escape", async () => {
    const dismiss = vi.fn();
    picker({ onSelect: vi.fn(), onDismiss: dismiss });
    const trigger = screen.getByRole("button", { name: "Insert emoji" });
    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const search = screen.getByPlaceholderText(/search/i);
    await userEvent.type(search, "smile");
    await userEvent.keyboard("{Escape}");
    expect(dismiss).toHaveBeenCalledOnce();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("opens the same picker directly for reactions and removes a reaction", async () => {
    const select = vi.fn();
    picker({ reaction: true, onSelect: select });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Remove my reaction" }));
    expect(select).toHaveBeenCalledWith(null);
  });

  it("positions an anchored reaction picker next to the arrow and restores message focus on Escape", async () => {
    const message = document.createElement("article");
    message.tabIndex = 0;
    document.body.append(message);
    const dismiss = vi.fn();
    try {
      picker({ reaction: true, anchor: { bounds: new DOMRect(280, 160, 32, 32), element: message }, onSelect: vi.fn(), onDismiss: dismiss });
      const panel = screen.getByRole("dialog", { name: "Choose reaction" });
      expect(panel).toHaveStyle({ position: "fixed", left: "280px", top: "200px" });
      expect(screen.queryByRole("button", { name: "Choose reaction" })).not.toBeInTheDocument();
      await userEvent.keyboard("{Escape}");
      expect(dismiss).toHaveBeenCalledOnce();
      expect(message).toHaveFocus();
    } finally {
      message.remove();
    }
  });

  it("clamps the reaction picker near the viewport edge and closes on outside touch", () => {
    const dismiss = vi.fn();
    picker({ reaction: true, anchor: { bounds: new DOMRect(window.innerWidth - 40, window.innerHeight - 50, 32, 32), element: null }, onSelect: vi.fn(), onDismiss: dismiss });
    expect(screen.getByRole("dialog", { name: "Choose reaction" })).toHaveStyle({ left: `${window.innerWidth - 368}px`, top: `${window.innerHeight - 538}px` });
    fireEvent.pointerDown(document.body, { pointerType: "touch" });
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it("explains a Premium loading failure inside the picker", async () => {
    picker({ reaction: true, onSelect: vi.fn() });
    await userEvent.click(screen.getByRole("button", { name: "Premium" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load Premium emoji");
  });
});
