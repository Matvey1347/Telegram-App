import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PromoCard } from "./promo-card";

const mocks = vi.hoisted(() => ({
  getPromo: vi.fn(),
  getInitialInviteLinks: vi.fn(),
  getAllInviteLinks: vi.fn(),
  sendPostPreview: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    promosApi: { ...actual.promosApi, get: mocks.getPromo },
    getTelegramChannelInitialInviteLink: mocks.getInitialInviteLinks,
    getAllTelegramChannelInviteLinks: mocks.getAllInviteLinks,
    telegramSystemBotApi: {
      ...actual.telegramSystemBotApi,
      connection: vi.fn().mockResolvedValue({
        connected: true,
        currentWorkspaceId: "workspace-1",
        botUsername: null,
      }),
      sendPostPreview: mocks.sendPostPreview,
    },
  };
});
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({
    startOperation: () => ({ succeed: vi.fn(), fail: vi.fn() }),
  }),
}));

const promo = {
  id: "promo-1",
  telegramChannelId: "channel-1",
  iconPresentation: { type: "unicode", value: "✨" },
  title: "Крео 1",
  previewText:
    "Начало рекламного текста, которое должно быть видно в карточке.",
  previewImageUrl: "https://cdn.test/promo.jpg",
  status: "active",
} as const;

describe("PromoCard", () => {
  it("shows video media in the promo preview card", () => {
    const { container } = render(
      <PromoCard
        promo={{
          ...promo,
          mediaItems: [
            {
              kind: "VIDEO",
              url: "https://cdn.test/preview.mp4",
              mimeType: "video/mp4",
            },
          ],
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    expect(container.querySelector("video")).toHaveAttribute(
      "src",
      "https://cdn.test/preview.mp4",
    );
    expect(container.querySelector("video")).toHaveAttribute("controls");
  });

  it("shows the creative opening and keeps edit and delete in the overflow menu", async () => {
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    const { container } = render(
      <PromoCard promo={promo} onEdit={onEdit} onDelete={onDelete} />,
    );

    expect(screen.getByText(/Начало рекламного текста/)).toBeInTheDocument();
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "https://cdn.test/promo.jpg",
    );
    expect(container.querySelector("img")).toHaveClass("h-auto", "w-full");
    expect(container.querySelector("img")).not.toHaveClass("object-cover");
    expect(container.querySelector("img")?.parentElement).not.toHaveClass(
      "aspect-[16/9]",
    );
    expect(
      screen.queryByRole("button", { name: "Edit" }),
    ).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Actions for Крео 1" }),
    );
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.scroll(window);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Actions for Крео 1" }),
    );
    await userEvent.click(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Actions for Крео 1" }),
    );
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledOnce();

    expect(onDelete).not.toHaveBeenCalled();
  });

  it("allows moving a creative to the client library without opening the editor", async () => {
    const onToggleClient = vi.fn();
    render(
      <PromoCard
        promo={promo}
        onEdit={vi.fn()}
        onToggleClient={onToggleClient}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Actions for Крео 1" }),
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Move to client promos" }),
    );
    expect(onToggleClient).toHaveBeenCalledOnce();
  });

  it("renders Telegram bold markup without visible delimiters", () => {
    render(
      <PromoCard
        promo={{ ...promo, previewText: "**Bold opening**" }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    expect(screen.getByText("Bold opening").tagName).toBe("B");
    expect(screen.queryByText(/\*\*/)).not.toBeInTheDocument();
  });

  it("sends the loaded promo to the bot without invite link selection or saving", async () => {
    mocks.sendPostPreview.mockResolvedValue({ status: "SENT" });
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    mocks.getPromo.mockResolvedValue({
      ...promo,
      text: "Join {{invite_link}} or https://t.me/+kept",
      buttonRows: [
        [{ text: "Join", url: "{{invite_link}}", style: "primary" }],
      ],
      defaultInviteLinkId: "old-link",
      defaultInviteLink: { id: "old-link", url: "https://t.me/+old" },
    });
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <PromoCard promo={promo} onEdit={onEdit} onDelete={onDelete} />
      </QueryClientProvider>,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Actions for Крео 1" }),
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Send to bot" }),
    );
    // The emoji stands on the card and again in the opened send window.
    await waitFor(() => expect(screen.getAllByText("✨")).toHaveLength(2));
    expect(screen.queryByText("Invite link")).not.toBeInTheDocument();
    const send = screen.getByRole("button", { name: "Send to bot" });
    await waitFor(() => expect(send).toBeEnabled());
    await userEvent.click(send);

    await waitFor(() =>
      expect(mocks.sendPostPreview).toHaveBeenCalledWith(
        expect.objectContaining({
          text: "Join https://t.me/+old or https://t.me/+kept",
          buttonRows: [
            [{ text: "Join", url: "https://t.me/+old", style: "primary" }],
          ],
        }),
      ),
    );
    expect(mocks.getPromo).toHaveBeenCalledWith("promo-1");
    expect(mocks.getInitialInviteLinks).not.toHaveBeenCalled();
    expect(mocks.getAllInviteLinks).not.toHaveBeenCalled();
    expect(onEdit).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();
  });

  it("does not send when the full promo cannot be loaded", async () => {
    mocks.getPromo.mockRejectedValue(new Error("network unavailable"));
    mocks.sendPostPreview.mockClear();
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <PromoCard promo={promo} onEdit={vi.fn()} onDelete={vi.fn()} />
      </QueryClientProvider>,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Actions for Крео 1" }),
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Send to bot" }),
    );
    expect(
      await screen.findByText("Could not load the promo post."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send to bot" })).toBeDisabled();
    expect(mocks.sendPostPreview).not.toHaveBeenCalled();
  });
});
