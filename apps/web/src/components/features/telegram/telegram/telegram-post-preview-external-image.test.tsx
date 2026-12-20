import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { RenderedPreviewText } from "./telegram-post-preview-content";
import { EditableTelegramPreviewText } from "./editable-telegram-preview-text";

describe("external images in post previews", () => {
  it("loads an external image only after a viewer chooses to, without a referrer", () => {
    const { container } = render(
      <RenderedPreviewText
        text="![Example](https://images.example.com/photo.png)"
        customEmojiPacks={[]}
      />,
    );

    expect(container.querySelector("img")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /load external image/i }));
    const image = screen.getByRole("img", { name: "Example" });
    expect(image).toHaveAttribute("src", "https://images.example.com/photo.png");
    expect(image).toHaveAttribute("referrerpolicy", "no-referrer");
  });

  it("preserves image markup when the editable preview loses focus", () => {
    const text = "![Example](https://images.example.com/photo.png)";
    const onChange = vi.fn();
    render(<EditableTelegramPreviewText value={text} onChange={onChange} />);
    const editor = screen.getByRole("textbox");
    fireEvent.blur(editor);
    expect(onChange).not.toHaveBeenCalledWith(expect.not.stringContaining(text));
    fireEvent.click(screen.getByRole("button", { name: /load external image/i }));
    fireEvent.blur(editor);
    expect(onChange).not.toHaveBeenCalledWith(expect.not.stringContaining(text));
  });
});
