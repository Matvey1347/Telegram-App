import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PromoQuickSendModal } from "./promo-quick-send-modal";

const flowState = vi.hoisted(() => ({
  sendStatus: "idle",
  error: null as string | null,
  lastPreview: null as null | {
    text: string;
    buttonRows: { url: string }[][];
  },
}));

const linkState = vi.hoisted(() => ({ hideL1: false }));

vi.mock("@/hooks/use-telegram-system-bot-post-flow", () => ({
  useTelegramSystemBotPostFlow: (options: { previewDraft: never }) => {
    flowState.lastPreview = options.previewDraft;
    return { ...flowState, send: vi.fn() };
  },
}));
vi.mock("@/lib/features/telegram/use-telegram-invite-link-options", () => ({
  useTelegramInviteLinkOptions: ({ seedLinks }: { seedLinks: unknown[] }) => ({
    links: [
      ...(linkState.hideL1 ? [] : [{ id: "l1", url: "https://t.me/+new" }]),
      ...seedLinks,
    ],
    loading: false,
    requestAll: vi.fn(),
  }),
}));
vi.mock("@/lib/features/telegram/use-register-telegram-invite-link", () => ({
  useRegisterTelegramInviteLink: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));
vi.mock("@/components/features/telegram/telegram/telegram-invite-link-select", () => ({
  TelegramInviteLinkSelect: ({ onChange }: { onChange: (id: string) => void }) => (
    <button onClick={() => onChange("l1")}>pick link</button>
  ),
}));
vi.mock("@/components/features/telegram/telegram/telegram-invite-link-create-inline", () => ({
  TelegramInviteLinkCreateInline: ({
    onCreated,
  }: {
    onCreated: (link: unknown) => void;
  }) => (
    <button onClick={() => onCreated({ id: "l2", url: "https://t.me/+made" })}>
      made link
    </button>
  ),
}));
vi.mock("@/lib/api", () => ({
  promosApi: { get: vi.fn() },
  telegramSystemBotApi: {
    connection: vi.fn().mockResolvedValue({ connected: true, currentWorkspaceId: "w" }),
  },
}));

const promo = {
  id: "p1",
  title: "Promo",
  text: "Join https://t.me/old now",
  buttonRows: [[{ text: "Go", url: "https://example.com/x" }]],
  telegramChannelId: "c1",
  iconPresentation: null,
} as never;

const legacyPromo = {
  ...(promo as object),
  text: "Join {{invite_link}} now",
  buttonRows: [[{ text: "Go", url: "{{invite_link}}" }]],
  defaultInviteLink: { url: "https://t.me/+saved" },
} as never;

function renderModal(onClose = vi.fn(), target = promo) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PromoQuickSendModal promo={target} draft onClose={onClose} />
    </QueryClientProvider>,
  );
  return onClose;
}

describe("PromoQuickSendModal", () => {
  beforeEach(() => {
    flowState.sendStatus = "idle";
    flowState.error = null;
  });

  it("shows the body loader with a disabled send button and no Sending label while sending", () => {
    flowState.sendStatus = "working";
    renderModal();
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Send to bot" })).toBeDisabled();
    expect(screen.queryByText(/Sending/)).not.toBeInTheDocument();
  });

  it("closes the window after a successful send", () => {
    flowState.sendStatus = "done";
    expect(renderModal()).toHaveBeenCalledOnce();
  });

  it("stays open with no loader after a failed send", () => {
    flowState.error = "Could not send";
    const onClose = renderModal();
    expect(screen.getByText("Could not send")).toBeVisible();
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-busy");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("sends the post unchanged when no link is chosen", () => {
    renderModal();
    expect(flowState.lastPreview?.text).toBe("Join https://t.me/old now");
    expect(flowState.lastPreview?.buttonRows[0][0].url).toBe("https://example.com/x");
  });

  it("replaces text and button links with the chosen link", () => {
    renderModal();
    fireEvent.click(screen.getByText("pick link"));
    expect(flowState.lastPreview?.text).toBe("Join https://t.me/+new now");
    expect(flowState.lastPreview?.buttonRows[0][0].url).toBe("https://t.me/+new");
  });

  it("uses a link created in place", () => {
    renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Create a new invite link" }));
    fireEvent.click(screen.getByText("made link"));
    expect(flowState.lastPreview?.text).toBe("Join https://t.me/+made now");
  });

  it("blocks sending while the chosen link URL is not loaded yet", () => {
    linkState.hideL1 = true;
    renderModal();
    fireEvent.click(screen.getByText("pick link"));
    expect(screen.getByRole("button", { name: "Send to bot" })).toBeDisabled();
    linkState.hideL1 = false;
  });

  it("fills a legacy placeholder with the saved link when none is chosen", () => {
    renderModal(vi.fn(), legacyPromo);
    expect(flowState.lastPreview?.text).toBe("Join https://t.me/+saved now");
    expect(flowState.lastPreview?.buttonRows[0][0].url).toBe("https://t.me/+saved");
  });

  it("replaces every link of a legacy promo with the chosen link", () => {
    renderModal(vi.fn(), legacyPromo);
    fireEvent.click(screen.getByText("pick link"));
    expect(flowState.lastPreview?.text).toBe("Join https://t.me/+new now");
    expect(flowState.lastPreview?.buttonRows[0][0].url).toBe("https://t.me/+new");
  });
});
