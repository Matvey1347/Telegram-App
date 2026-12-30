import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { telegramSystemBotApi } from "@/lib/api";
import { AdSaleSharedPostEditor } from "./ad-sale-shared-post-editor";
import { I18nProvider } from "@/providers/i18n-provider";

vi.mock("@/lib/api", () => ({
  telegramSystemBotApi: {
    sendPostPreview: vi.fn(),
  },
}));

vi.mock("@/components/features/telegram/telegram/telegram-post-draft-editor", () => ({
  TelegramPostDraftEditor: ({ draft, titleField, onChange }: { draft: { text: string }; titleField: string; onChange: (draft: { text: string }) => void }) =>
    titleField === "visible" ? <input aria-label="Post text" value={draft.text} onChange={event => onChange({ ...draft, text: event.target.value })} /> : <div>Post preview</div>,
}));

describe("AdSaleSharedPostEditor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(telegramSystemBotApi.sendPostPreview).mockResolvedValue({
      status: "SENT",
    });
  });

  it("sends the current unsaved shared-post draft to the System Bot", async () => {
    const draft = {
      title: "Shared campaign",
      text: "Current post copy",
      imageUrls: ["https://cdn.test/post.jpg"],
      buttonRows: [[{ text: "Open", url: "https://example.com", style: "primary" }]],
    };
    const sale = {
      id: "sale-1",
      placements: [{ managedPost: draft }],
    } as never;

    render(
      <I18nProvider initialLocale="en"><AdSaleSharedPostEditor
        sale={sale}
        channelTitle="Advertising post"
        onSave={vi.fn()}
      /></I18nProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Post text"), { target: { value: "Unsaved changes" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to bot" }));

    expect(await screen.findByText("Sent to the bot")).toBeInTheDocument();
    expect(telegramSystemBotApi.sendPostPreview).toHaveBeenCalledWith(
      expect.objectContaining({ ...draft, text: "Unsaved changes" }),
    );
  });
});
