import { screen } from "@testing-library/react";
import { renderInRussian as render } from "@/test/render-with-i18n";
import { describe, expect, it, vi } from "vitest";
import { AiPostingWatermarkPreview } from "./ai-posting-watermark-preview";

describe("AI Posting watermark preview", () => {
  it("shows a stored photo as-is when the publication has no clean original", () => {
    const props = {
      imageUrl: "https://example.test/stored-photo.jpg",
      avatarUrl: "https://example.test/avatar.jpg",
      storedImageOnly: true,
      settings: {
        enabled: true, size: 12, opacity: 100, x: 100, y: 100, glass: true,
        look: "light", onPositionChange: vi.fn(),
      },
    };
    const { container } = render(<AiPostingWatermarkPreview {...props} />);
    const images = Array.from(container.querySelectorAll("img"), (image) => image.getAttribute("src"));
    expect(images).toEqual([props.imageUrl]);
    expect(screen.queryByRole("button", { name: "Переместить водяной знак" })).toBeNull();
  });

  it("updates the fallback badge size and opacity while rendering a clean original", () => {
    const props = {
      imageUrl: "https://example.test/original.jpg",
      avatarUrl: "https://example.test/avatar.jpg",
      settings: { enabled: true, size: 12, opacity: 100, x: 100, y: 100, onPositionChange: vi.fn() },
    };
    const { rerender } = render(<AiPostingWatermarkPreview {...props} />);
    const watermark = screen.getByRole("button", { name: "Переместить водяной знак" });
    rerender(<AiPostingWatermarkPreview {...props} settings={{ ...props.settings, size: 20, opacity: 25 }} />);
    expect(watermark.style.getPropertyValue("--watermark-size")).toBe("20cqmin");
    expect(watermark.style.opacity).toBe("0.25");
  });

  it("shows the API render as the picture and turns the badge into an invisible drag handle", () => {
    const { container } = render(
      <AiPostingWatermarkPreview
        imageUrl="https://example.test/original.jpg"
        avatarUrl="https://example.test/avatar.jpg"
        renderedUrl="data:image/jpeg;base64,AAAA"
        settings={{ enabled: true, size: 12, opacity: 100, x: 100, y: 100, glass: true, onPositionChange: vi.fn() }}
      />,
    );
    expect(container.querySelector("img")?.getAttribute("src")).toBe("data:image/jpeg;base64,AAAA");
    const handle = screen.getByRole("button", { name: "Переместить водяной знак" });
    expect(handle.querySelector("img")).toBeNull();
    expect(handle.className).toContain("bg-transparent");
  });

  it("keeps the CSS badge until the first render arrives", () => {
    render(
      <AiPostingWatermarkPreview
        imageUrl="https://example.test/original.jpg"
        avatarUrl="https://example.test/avatar.jpg"
        settings={{ enabled: true, size: 12, opacity: 100, x: 100, y: 100, glass: true, onPositionChange: vi.fn() }}
      />,
    );
    expect(screen.getByRole("button", { name: "Переместить водяной знак" }).querySelector("img")).not.toBeNull();
  });
});
