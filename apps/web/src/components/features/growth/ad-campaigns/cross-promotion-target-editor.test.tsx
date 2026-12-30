import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { telegramChannelsApi } from "@/lib/api";
import { CrossPromotionTargetEditor } from "./cross-promotion-target-editor";

vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: vi.fn(), startOperation: vi.fn() }),
}));

const mocks = vi.hoisted(() => ({
  register: vi.fn(),
  onRegistered: undefined as
    | ((link: { id: string; name: string; url: string }, url: string) => void)
    | undefined,
}));

vi.mock("@/lib/features/telegram/use-telegram-invite-link-options", () => ({
  useTelegramInviteLinkOptions: () => ({
    links: [],
    initialLink: null,
    requestAll: vi.fn(),
    loading: false,
  }),
}));

vi.mock("@/lib/features/telegram/use-register-telegram-invite-link", () => ({
  useRegisterTelegramInviteLink: (options: {
    onRegistered: (link: { id: string; name: string; url: string }, url: string) => void;
  }) => {
    mocks.onRegistered = options.onRegistered;
    return {
      mutateAsync: mocks.register,
      isError: false,
    };
  },
}));

describe("CrossPromotionTargetEditor", () => {
  it("offers invite-link verification directly inside the select", async () => {
    const user = userEvent.setup();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    mocks.register.mockImplementation(async (url: string) => {
      mocks.onRegistered?.(
        {
          id: "verified-link",
          name: "Telegram campaign title",
          url,
        },
        url,
      );
    });
    const onResolved = vi.fn();

    render(
      <QueryClientProvider client={client}>
        <CrossPromotionTargetEditor
          channel={{ id: "channel-1", title: "Channel" } as never}
          value={{ telegramChannelId: "channel-1", inviteLinkId: "" }}
          onChange={vi.fn()}
          onResolved={onResolved}
          showPromo={false}
        />
      </QueryClientProvider>,
    );

    await user.click(
      screen.getByRole("button", { name: "Tracking invite link: Select invite link" }),
    );
    await user.type(
      screen.getByPlaceholderText("Search invite links"),
      "https://t.me/+trackingLink",
    );
    await user.click(
      screen.getByRole("button", { name: "Verify and add this invite link" }),
    );

    expect(mocks.register).toHaveBeenCalledWith("https://t.me/+trackingLink");
    expect(onResolved).toHaveBeenCalledWith(
      expect.objectContaining({
        inviteLink: expect.objectContaining({
          name: "Telegram campaign title",
        }),
      }),
    );
  });

  it("keeps the create-link window with its data on failure, shows the loader while creating and closes on success", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.spyOn(telegramChannelsApi, "inviteLinkAccounts").mockResolvedValue([
      { sourceId: "acc", isPreferredInviteLinkAccount: true, role: "OWNER", displayName: "@me", avatarUrl: null },
    ] as never);
    let settle!: (ok: boolean) => void;
    vi.spyOn(telegramChannelsApi, "createInviteLink")
      .mockReturnValueOnce(new Promise((_, reject) => { settle = () => reject(new Error("denied")); }))
      .mockResolvedValueOnce({ id: "l1", name: "", url: "https://t.me/+x", creatorUsername: null, creatorPhotoUrl: null } as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <CrossPromotionTargetEditor
          channel={{ id: "channel-1", title: "Channel" } as never}
          value={{ telegramChannelId: "channel-1", inviteLinkId: "" }}
          onChange={vi.fn()}
          showPromo={false}
        />
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Create a new invite link" }));
    await user.type(screen.getByPlaceholderText("e.g. Mutual promotion October"), "October VP");
    const submit = screen.getByRole("button", { name: "Create and select" });
    await waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).not.toBeNull());
    expect(submit).toBeDisabled();
    await act(async () => { settle(false); });
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).toBeNull());
    expect(screen.getByRole("dialog", { name: "Create tracking invite link" })).toBeVisible();
    expect(screen.getByPlaceholderText("e.g. Mutual promotion October")).toHaveValue("October VP");

    await user.click(screen.getByRole("button", { name: "Create and select" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Create tracking invite link" })).toBeNull());
    expect(document.querySelector("[data-modal-loader]")).toBeNull();
  });

  it("opens the real create-link form with the generated «partner//day/month» name", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.spyOn(telegramChannelsApi, "inviteLinkAccounts").mockResolvedValue([
      { sourceId: "acc", isPreferredInviteLinkAccount: true, role: "OWNER", displayName: "@me", avatarUrl: null },
    ] as never);
    const create = vi.spyOn(telegramChannelsApi, "createInviteLink").mockResolvedValue(
      { id: "l1", name: "", url: "https://t.me/+x", creatorUsername: null, creatorPhotoUrl: null } as never,
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <CrossPromotionTargetEditor
          channel={{ id: "channel-1", title: "Channel" } as never}
          value={{ telegramChannelId: "channel-1", inviteLinkId: "" }}
          onChange={vi.fn()}
          showPromo={false}
          inviteLinkTitle="Acme//5/12"
        />
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Create a new invite link" }));
    expect(screen.getByPlaceholderText("e.g. Mutual promotion October")).toHaveValue("Acme//5/12");
    const submit = screen.getByRole("button", { name: "Create and select" });
    await waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(JSON.stringify(create.mock.calls[0])).toContain("Acme//5/12");
  });
});
