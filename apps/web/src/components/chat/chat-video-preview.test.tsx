import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { AttachmentPreview } from "./attachment-preview";

it("opens video inside the message only on demand and offers a download after a playback error", async () => {
  const openVideo = vi.fn().mockResolvedValue({ url: "/media/stream", downloadUrl: "/media/stream?download=1" });
  render(<I18nProvider initialLocale="en"><AttachmentPreview attachment={{ id: "video", kind: "video", name: "Clip.mp4", openVideo }} /></I18nProvider>);
  expect(openVideo).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Play video" }));
  const video = await screen.findByLabelText("Clip.mp4");
  expect(video.tagName).toBe("VIDEO");
  expect(video).toHaveAttribute("playsinline");
  expect(video).toHaveAttribute("src", "/media/stream");
  fireEvent.error(video);
  expect(screen.getByRole("alert")).toHaveTextContent("Playback failed");
  expect(screen.getByRole("link", { name: "Download video" })).toHaveAttribute("href", "/media/stream?download=1");
});
