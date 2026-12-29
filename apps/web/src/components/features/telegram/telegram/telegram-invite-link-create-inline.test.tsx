import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { telegramChannelKeys } from "@/lib/query-keys";
import { TelegramInviteLinkCreateInline } from "./telegram-invite-link-create-inline";

const mocks = vi.hoisted(() => ({
  sources: vi.fn(),
  createInviteLink: vi.fn(),
  listLinks: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  getAllTelegramChannelInviteLinks: mocks.listLinks,
  telegramChannelsApi: {
    inviteLinkAccounts: mocks.sources,
    createInviteLink: mocks.createInviteLink,
  },
}));

const pushToast = vi.hoisted(() => vi.fn());
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast, startOperation: vi.fn() }),
}));

beforeAll(() => {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", ResizeObserverMock);
});
beforeEach(() => { sessionStorage.clear(); vi.clearAllMocks(); });

describe("TelegramInviteLinkCreateInline", () => {
  it("requires a fresh review after a second unknown outcome in another form", async () => {
    mocks.sources.mockResolvedValue([{ sourceId: "system-bot-production", displayName: "Nexeloq", role: "ADMIN", canCreate: true }]);
    const networkError = () => Object.assign(new Error("network"), { isAxiosError: true });
    mocks.createInviteLink.mockRejectedValueOnce(networkError()).mockRejectedValueOnce(networkError());
    mocks.listLinks.mockResolvedValue([]);
    render(<QueryClientProvider client={new QueryClient()}>
      <section data-testid="form-a"><TelegramInviteLinkCreateInline channelId="shared-channel" open onCreated={vi.fn()} /></section>
      <section data-testid="form-b"><TelegramInviteLinkCreateInline channelId="shared-channel" open onCreated={vi.fn()} /></section>
    </QueryClientProvider>);
    const a = within(screen.getByTestId("form-a")), b = within(screen.getByTestId("form-b"));
    for (const form of [a, b]) fireEvent.change(form.getByPlaceholderText("e.g. Mutual promotion October"), { target: { value: "Link" } });
    await waitFor(() => expect(a.getByRole("button", { name: "Create and select" })).toBeEnabled());
    fireEvent.click(a.getByRole("button", { name: "Create and select" }));
    await a.findByText(/The link may have been created/);
    fireEvent.click(a.getByRole("button", { name: "Refresh and review links" }));
    await a.findByRole("button", { name: "I checked, create again" });
    fireEvent.click(b.getByRole("button", { name: "Refresh and review links" }));
    fireEvent.click(await b.findByRole("button", { name: "I checked, create again" }));
    await waitFor(() => expect(b.getByRole("button", { name: "Create and select" })).toBeEnabled());
    fireEvent.click(b.getByRole("button", { name: "Create and select" }));
    await waitFor(() => expect(mocks.createInviteLink).toHaveBeenCalledTimes(2));
    await b.findByText(/The link may have been created/);
    expect(a.queryByRole("button", { name: "I checked, create again" })).toBeNull();
    expect(a.getByRole("button", { name: "Create and select" })).toBeDisabled();
  });
  it("limits an account title even when it was entered while Nexeloq was selected", async () => {
    mocks.sources.mockResolvedValue([
      { sourceId: "system-bot-production", displayName: "Nexeloq", role: "ADMIN", canCreate: true },
      { sourceId: "account", displayName: "Account", role: "OWNER", canCreate: true },
    ]);
    mocks.createInviteLink.mockResolvedValueOnce({ id: "account-link", name: "Link", url: "https://t.me/+new" });
    render(<QueryClientProvider client={new QueryClient()}><TelegramInviteLinkCreateInline channelId="long-title-channel" open onCreated={vi.fn()} /></QueryClientProvider>);
    const title = screen.getByPlaceholderText("e.g. Mutual promotion October");
    fireEvent.change(title, { target: { value: "A".repeat(48) } });
    fireEvent.click(await screen.findByRole("button", { name: /Nexeloq/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Account/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create and select" }));
    await waitFor(() => expect(mocks.createInviteLink).toHaveBeenCalledWith("long-title-channel", expect.objectContaining({ mtprotoAccountId: "account", title: "A".repeat(32) })));
  });
  it("selects Nexeloq with the keyboard", async () => {
    mocks.sources.mockResolvedValue([
      { sourceId: "account", displayName: "Account", role: "OWNER", canCreate: true },
      { sourceId: "system-bot-production", displayName: "Nexeloq", role: "ADMIN", canCreate: true },
    ]);
    mocks.createInviteLink.mockResolvedValueOnce({ id: "bot-link", name: "Link", url: "https://t.me/+new" });
    render(<QueryClientProvider client={new QueryClient()}><TelegramInviteLinkCreateInline channelId="keyboard-channel" open onCreated={vi.fn()} /></QueryClientProvider>);
    fireEvent.change(screen.getByPlaceholderText("e.g. Mutual promotion October"), { target: { value: "Link" } });
    const account = await screen.findByRole("button", { name: /Account/ });
    account.focus();
    const user = userEvent.setup();
    await user.keyboard("{Enter}");
    const bot = await screen.findByRole("button", { name: /Nexeloq/ });
    bot.focus();
    await user.keyboard("{Enter}");
    fireEvent.click(screen.getByRole("button", { name: "Create and select" }));
    await waitFor(() => expect(mocks.createInviteLink).toHaveBeenCalledWith("keyboard-channel", expect.objectContaining({ mtprotoAccountId: "system-bot-production" })));
  });
  it.each([undefined, 502])("keeps creation blocked after an ambiguous response (%s), even after reopening", async (status) => {
    mocks.sources.mockResolvedValue([{ sourceId: "system-bot-production", displayName: "Nexeloq", role: "ADMIN", canCreate: true }]);
    mocks.createInviteLink.mockRejectedValueOnce(Object.assign(new Error("network"), { isAxiosError: true, ...(status ? { response: { status, data: {} } } : {}) }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = (open: boolean) => <QueryClientProvider client={client}><TelegramInviteLinkCreateInline channelId="ambiguous-channel" open={open} onCreated={vi.fn()} /></QueryClientProvider>;
    const { rerender, unmount } = render(view(true));
    fireEvent.change(screen.getByPlaceholderText("e.g. Mutual promotion October"), { target: { value: "Link" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Create and select" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Create and select" }));
    expect(await screen.findByText(/The link may have been created/)).toBeVisible();
    rerender(view(false));
    rerender(view(true));
    expect(screen.getByRole("button", { name: "Create and select" })).toBeDisabled();
    unmount();
    render(view(true));
    fireEvent.change(screen.getByPlaceholderText("e.g. Mutual promotion October"), { target: { value: "Link" } });
    expect(screen.getByRole("button", { name: "Create and select" })).toBeDisabled();
    mocks.listLinks.mockResolvedValueOnce([{ id: "known", name: "Known", url: "https://t.me/+known" }]);
    fireEvent.click(screen.getByRole("button", { name: "Refresh and review links" }));
    expect(await screen.findByText(/https:\/\/t.me\/\+known/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "I checked, create again" }));
    expect(screen.getByRole("button", { name: "Create and select" })).toBeEnabled();
  });
  it("allows retry after an explicit Telegram refusal", async () => {
    mocks.sources.mockResolvedValue([{ sourceId: "system-bot-production", displayName: "Nexeloq", role: "ADMIN", canCreate: true }]);
    mocks.createInviteLink.mockRejectedValueOnce(Object.assign(new Error("denied"), { isAxiosError: true, response: { status: 400, data: {} } }));
    render(<QueryClientProvider client={new QueryClient()}><TelegramInviteLinkCreateInline channelId="denied-channel" open onCreated={vi.fn()} /></QueryClientProvider>);
    fireEvent.change(screen.getByPlaceholderText("e.g. Mutual promotion October"), { target: { value: "Link" } });
    const submit = screen.getByRole("button", { name: "Create and select" });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    await waitFor(() => expect(mocks.createInviteLink).toHaveBeenCalledOnce());
    await waitFor(() => expect(submit).toBeEnabled());
    expect(screen.queryByText(/The link may have been created/)).toBeNull();
  });
  it("prevents a blind retry when Telegram may already have created the link", async () => {
    mocks.sources.mockResolvedValue([{ sourceId: "system-bot-production", displayName: "Nexeloq", role: "ADMIN", avatarUrl: null, canCreate: true }]);
    mocks.createInviteLink.mockRejectedValueOnce(Object.assign(new Error("conflict"), { isAxiosError: true, response: { status: 409, data: { code: "INVITE_CREATION_UNKNOWN", details: { url: "https://t.me/+known" } } } }));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}><TelegramInviteLinkCreateInline channelId="channel-1" open onCreated={vi.fn()} /></QueryClientProvider>);
    fireEvent.change(screen.getByPlaceholderText("e.g. Mutual promotion October"), { target: { value: "Link" } });
    const submit = screen.getByRole("button", { name: "Create and select" });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    expect(await screen.findByText(/The link may have been created/)).toBeVisible();
    expect(submit).toBeDisabled();
    expect(screen.getByText("https://t.me/+known")).toBeVisible();
  });
  it("disables paid links for Nexeloq and submits the bot as creator", async () => {
    mocks.sources.mockResolvedValue([{ sourceId: "system-bot-production", displayName: "Nexeloq", role: "ADMIN", avatarUrl: null, canCreate: true }]);
    mocks.createInviteLink.mockResolvedValueOnce({ id: "bot-link", name: "Link", url: "https://t.me/+new", creatorFirstName: "Nexeloq" });
    render(<QueryClientProvider client={new QueryClient()}><TelegramInviteLinkCreateInline channelId="channel-1" open onCreated={vi.fn()} /></QueryClientProvider>);
    fireEvent.change(screen.getByPlaceholderText("e.g. Mutual promotion October"), { target: { value: "Link" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Require monthly fee" })).toBeDisabled());
    expect(screen.getByText("Paid links are unavailable for Nexeloq.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create and select" }));
    await waitFor(() => expect(mocks.createInviteLink).toHaveBeenLastCalledWith("channel-1", expect.objectContaining({ mtprotoAccountId: "system-bot-production" })));
  });
  it("shows an unavailable Nexeloq creator with a permission hint and prevents creation", async () => {
    mocks.sources.mockResolvedValue([{ sourceId: "system-bot-production", displayName: "Nexeloq", role: "ADMIN", avatarUrl: null, canCreate: false, unavailableReason: "Grant Add Users permission" }]);
    render(<QueryClientProvider client={new QueryClient()}><TelegramInviteLinkCreateInline channelId="channel-1" open onCreated={vi.fn()} /></QueryClientProvider>);
    fireEvent.change(screen.getByPlaceholderText("e.g. Mutual promotion October"), { target: { value: "Link" } });
    await screen.findByText(/Grant Add Users permission/);
    expect(screen.getByRole("button", { name: "Create and select" })).toBeDisabled();
  });

  it("explains how to add Nexeloq when the bot is absent", async () => {
    mocks.sources.mockResolvedValue([{ sourceId: "system-bot-production", displayName: "Nexeloq", role: "ADMIN", canCreate: false, unavailableCode: "botMissing", unavailableReason: "Add the bot" }]);
    render(<QueryClientProvider client={new QueryClient()}><TelegramInviteLinkCreateInline channelId="missing-bot" open onCreated={vi.fn()} /></QueryClientProvider>);
    expect(await screen.findByText(/Add Nexeloq as a channel administrator with permission to add users/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Create and select" })).toBeDisabled();
  });

  it.each([true, false])("uses the default when eligible and falls back otherwise (eligible: %s)", async (eligible) => {
    mocks.sources.mockResolvedValue([
      ...(eligible ? [{
        sourceId: "other",
        role: "ADMIN",
        displayName: "@other",
        isPreferredInviteLinkAccount: false,
      }] : []),
      {
        sourceId: "account-1",
        isPreferredInviteLinkAccount: eligible,
        role: "OWNER",
        displayName: "@creator",
        avatarUrl: "https://cdn.test/creator.jpg",
      },
    ]);
    const created = {
      id: "created-link",
      telegramChannelId: "channel-1",
      name: "",
      url: "https://t.me/+created",
      creatorUsername: null,
      creatorPhotoUrl: null,
    };
    let finishRequest!: (value: typeof created) => void;
    mocks.createInviteLink.mockReturnValueOnce(
      new Promise<typeof created>((resolve) => { finishRequest = resolve; }),
    );
    const onCreated = vi.fn();
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    render(
      <QueryClientProvider client={client}>
        <TelegramInviteLinkCreateInline
          channelId="channel-1"
          open
          onCreated={onCreated}
        />
      </QueryClientProvider>,
    );

    fireEvent.change(
      screen.getByPlaceholderText("e.g. Mutual promotion October"),
      {
        target: { value: "October VP" },
      },
    );
    const submit = screen.getByRole("button", { name: "Create and select" });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    await waitFor(() =>
      expect(mocks.createInviteLink).toHaveBeenLastCalledWith(
        "channel-1",
        expect.objectContaining({ mtprotoAccountId: "account-1" }),
      ),
    );
    act(() => client.setQueryData(telegramChannelKeys.inviteLinkAccounts("channel-1"), []));
    await screen.findByText("No connected MTProto account can manage invite links for this channel.");
    await act(async () => { finishRequest(created); });

    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "created-link",
          name: "October VP",
          url: "https://t.me/+created",
          creatorUsername: "creator",
          creatorPhotoUrl: "https://cdn.test/creator.jpg",
        }),
      ),
    );
  });

  it("reports pending to the hosting modal and releases it when creation fails", async () => {
    mocks.sources.mockResolvedValue([{
      sourceId: "account-1", isPreferredInviteLinkAccount: true, role: "OWNER", displayName: "@creator", avatarUrl: null,
    }]);
    let fail!: (error: Error) => void;
    mocks.createInviteLink.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    const onPendingChange = vi.fn();
    const onCreated = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
        <TelegramInviteLinkCreateInline channelId="channel-1" open onCreated={onCreated} onPendingChange={onPendingChange} />
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByPlaceholderText("e.g. Mutual promotion October"), { target: { value: "October VP" } });
    const submit = screen.getByRole("button", { name: "Create and select" });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    await waitFor(() => expect(onPendingChange).toHaveBeenLastCalledWith(true));
    expect(submit).toBeDisabled();
    expect(screen.queryByText("Creating in Telegram…")).toBeNull();
    await act(async () => { fail(new Error("denied")); });

    await waitFor(() => expect(onPendingChange).toHaveBeenLastCalledWith(false));
    expect(pushToast).toHaveBeenCalledWith("denied", "error");
    expect(onCreated).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText("e.g. Mutual promotion October")).toHaveValue("October VP");
    expect(screen.getByRole("button", { name: "Create and select" })).toBeEnabled();
  });

  it("uses discrete accessible sliders for the Telegram time and user limits", async () => {
    mocks.sources.mockResolvedValue([]);
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    render(
      <QueryClientProvider client={client}>
        <TelegramInviteLinkCreateInline
          channelId="channel-1"
          open
          onCreated={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const timeSlider = screen.getByRole("slider", {
      name: "Invite link time limit",
    });
    const userSlider = screen.getByRole("slider", {
      name: "Invite link user limit",
    });

    expect(timeSlider).toHaveAttribute("aria-valuenow", "3");
    expect(userSlider).toHaveAttribute("aria-valuenow", "4");
    fireEvent.keyDown(timeSlider, { key: "ArrowLeft" });
    fireEvent.keyDown(userSlider, { key: "ArrowLeft" });

    expect(timeSlider).toHaveAttribute("aria-valuenow", "2");
    expect(userSlider).toHaveAttribute("aria-valuenow", "3");
    expect(screen.getByText("Expiry date")).toBeVisible();
    expect(screen.getByPlaceholderText("Telegram validates its current maximum")).toHaveValue("100");
  });
});
