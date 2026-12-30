import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TelegramChannelMessageTemplateEditor } from "./telegram-channel-message-template-editor";

const { iconPickerSpy, design } = vi.hoisted(() => ({
  iconPickerSpy: vi.fn(),
  design: { current: "classic" },
}));

vi.mock("@/components/icons/icon-picker", () => ({
  IconPicker: (props: unknown) => {
    iconPickerSpy(props);
    return <button type="button">Choose emoji</button>;
  },
}));
vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: design.current, theme: "light" } }),
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: vi.fn() }),
}));
vi.mock("./telegram-text-editor", () => ({
  TelegramTextEditor: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (value: string) => void;
  }) => (
    <textarea
      aria-label="Template text"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

describe("TelegramChannelMessageTemplateEditor", () => {
  it("keeps the template emoji control available in the editor", () => {
    iconPickerSpy.mockClear();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <TelegramChannelMessageTemplateEditor
          channels={[]}
          networks={[]}
          onDraftChange={vi.fn()}
          onClearDraft={vi.fn()}
          onSaved={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.queryByText("Back to templates")).not.toBeInTheDocument();
    expect(iconPickerSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        icon: { type: "unicode", value: "📣" },
      }),
    );
  });

  it("configures channel information through grouped controls", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <TelegramChannelMessageTemplateEditor
          channels={[]}
          networks={[]}
          onDraftChange={vi.fn()}
          onClearDraft={vi.fn()}
          onSaved={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByRole("tab", { name: "Text" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.queryByLabelText("Template body")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: "Channel info" }));

    expect(screen.getByRole("switch", { name: /TgStat link/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("switch", { name: /TgStat link/ }).querySelector("[data-shared-switch]"))
      .toHaveClass("bg-emerald-600");
    expect(
      screen.getByRole("switch", { name: /Short description/ }),
    ).toHaveAttribute("aria-checked", "false");
    expect(
      screen.getByRole("radio", { name: "Title as link" }),
    ).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("📣 Title — 🔗 link")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("radio", { name: "Title — link" }));
    expect(screen.getByRole("radio", { name: "Title — link" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("shows the price currency on the target total and keeps it in the draft", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const onDraftChange = vi.fn();
    render(
      <QueryClientProvider client={client}>
        <TelegramChannelMessageTemplateEditor
          channels={[]}
          networks={[]}
          onDraftChange={onDraftChange}
          onClearDraft={vi.fn()}
          onSaved={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await userEvent.click(screen.getByRole("tab", { name: "Prices" }));
    await userEvent.click(screen.getByRole("tab", { name: "Offer settings" }));
    const total = screen.getByText("Target total (optional)").parentElement!.querySelector("input")!;
    expect(total.nextElementSibling?.textContent).toBe("грн");
    await userEvent.type(total, "1500");

    await waitFor(() =>
      expect(onDraftChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({ targetTotal: "1500" }),
        }),
        expect.anything(),
      ),
    );
  });

  it("stores the selected calculation through the inferred body token", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const onDraftChange = vi.fn();
    render(
      <QueryClientProvider client={client}>
        <TelegramChannelMessageTemplateEditor
          channels={[]}
          networks={[]}
          onDraftChange={onDraftChange}
          onClearDraft={vi.fn()}
          onSaved={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await userEvent.click(screen.getByRole("tab", { name: "Prices" }));
    await userEvent.click(screen.getByRole("tab", { name: "Offer settings" }));
    await userEvent.click(
      screen.getByRole("button", { name: "Price calculation: Sales / public CPM" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Internal CPM" }));

    await waitFor(() =>
      expect(onDraftChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({
            bodyTemplate: expect.stringContaining("{{product_internal_price}}"),
          }),
        }),
        expect.anything(),
      ),
    );
  });

  it("takes its look from the window, not from the chosen design", async () => {
    design.current = "v2";
    try {
      render(
        <QueryClientProvider client={new QueryClient()}>
          <TelegramChannelMessageTemplateEditor
            channels={[]}
            networks={[]}
            onDraftChange={vi.fn()}
            onClearDraft={vi.fn()}
            onSaved={vi.fn()}
          />
        </QueryClientProvider>,
      );

      expect(screen.getByRole("button", { name: "Save template" })).toBeVisible();
      expect(screen.getByText(/Add line breaks here/)).toBeVisible();
      await userEvent.click(screen.getByRole("tab", { name: "Channel info" }));
      expect(screen.getByText(/Show TgStat only/)).toBeVisible();
    } finally {
      design.current = "classic";
    }
  });
});
