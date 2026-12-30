import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { renderWithI18n } from "@/test/render-with-i18n";
import { SaleReviewPosts } from "./sale-review-posts";

const api = vi.hoisted(() => ({ sendPostPreview: vi.fn() }));
vi.mock("@/lib/api", () => ({ telegramSystemBotApi: api }));
vi.mock("@/providers/telegram-system-bot-import-conflict-provider", () => ({ useTelegramSystemBotImportConflict: () => vi.fn() }));

it("sends each placement's current post and substituted client link to the bot", async () => {
  api.sendPostPreview.mockResolvedValue({ status: "SENT" });
  const placements = ["one", "two"].map((key, index) => ({
    key, channelId: key, date: "2099-06-15", time: "12:00", timezone: "UTC", inviteLinkUrl: `https://t.me/+client${index}`,
    managedPostDraft: { title: key, text: "Join {{invite_link}}", imageUrls: [`https://cdn.test/${key}.jpg`], buttonRows: [[{ text: "Join", url: "{{invite_link}}" }]] },
  }));
  renderWithI18n(<SaleReviewPosts placements={placements as never} channels={[{ id: "one", title: "First" }, { id: "two", title: "Second" }] as never} connected username="bot" />);
  const buttons = screen.getAllByRole("button", { name: /send.*bot/i });
  expect(buttons).toHaveLength(2);
  fireEvent.click(buttons[1]);
  await waitFor(() => expect(api.sendPostPreview).toHaveBeenCalledWith(expect.objectContaining({ text: "Join https://t.me/+client1", imageUrls: ["https://cdn.test/two.jpg"], buttonRows: [[expect.objectContaining({ url: "https://t.me/+client1" })]] })));
  expect(await screen.findByText(/sent to the bot/i)).toBeVisible();
});

it("explains how to connect the bot when it is unavailable", () => {
  const placements = [{ key: "one", channelId: "one", managedPostDraft: { title: "Post", text: "Post", imageUrls: [], buttonRows: [] } }];
  renderWithI18n(<SaleReviewPosts placements={placements as never} channels={[]} connected={false} username="bot" />);
  expect(screen.getByText(/system bot is not connected/i)).toBeVisible();
  expect(screen.getByRole("link", { name: /connect the bot/i })).toHaveAttribute("href", "https://t.me/bot?start=connect");
});

it("shows that a preview is being sent until the request finishes", async () => {
  let finish!: () => void;
  api.sendPostPreview.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  const placements = [{ key: "one", channelId: "one", managedPostDraft: { title: "Post", text: "Post", imageUrls: [], buttonRows: [] } }];
  renderWithI18n(<SaleReviewPosts placements={placements as never} channels={[]} connected username="bot" />);
  fireEvent.click(screen.getByRole("button", { name: /send.*bot/i }));
  expect(screen.getByRole("button", { name: /sending/i })).toBeDisabled();
  finish();
  expect(await screen.findByText(/sent to the bot/i)).toBeVisible();
});

it("shows a retryable error when the bot cannot receive the post", async () => {
  api.sendPostPreview.mockRejectedValueOnce(new Error("unavailable"));
  const placements = [{ key: "one", channelId: "one", managedPostDraft: { title: "Post", text: "Post", imageUrls: [], buttonRows: [] } }];
  renderWithI18n(<SaleReviewPosts placements={placements as never} channels={[]} connected username="bot" />);
  fireEvent.click(screen.getByRole("button", { name: /send.*bot/i }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/could not send/i);
  expect(screen.getByRole("button", { name: /send.*bot/i })).toBeEnabled();
});

it("warns when a Premium channel may publish a long caption differently", () => {
  const placements = [{ key: "one", channelId: "one", managedPostDraft: { title: "Post", text: "a".repeat(1025), imageUrls: ["https://cdn.test/photo.jpg"], buttonRows: [[{ text: "Join", url: "https://t.me/+client" }]] } }];
  renderWithI18n(<SaleReviewPosts placements={placements as never} channels={[]} connected username="bot" />);
  expect(screen.getByText(/premium.*caption/i)).toBeVisible();
});
