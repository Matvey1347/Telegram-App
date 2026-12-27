import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createChannelSettingsDraft } from "./channel-settings-draft";
import {
  ChannelPresentationSettingsModal,
  selectPrimaryInviteLink,
} from "./channel-presentation-settings-modal";

const mocks = vi.hoisted(() => ({
  registerInviteLink: vi.fn(),
  inviteLinkAccounts: vi.fn(),
  createInviteLink: vi.fn(),
  getAllInviteLinks: vi.fn(),
  getInitialInviteLink: vi.fn(),
  startOperation: vi.fn(),
  succeed: vi.fn(),
  fail: vi.fn(),
  updateQuiet: vi.fn(),
  pushToast: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    getAllTelegramChannelInviteLinks: mocks.getAllInviteLinks,
    getTelegramChannelInitialInviteLink: mocks.getInitialInviteLink,
    telegramChannelsApi: {
      ...actual.telegramChannelsApi,
      registerInviteLink: mocks.registerInviteLink,
      inviteLinkAccounts: mocks.inviteLinkAccounts,
      createInviteLink: mocks.createInviteLink,
      updateQuiet: mocks.updateQuiet,
    },
  };
});
vi.mock("@/components/icons/icon-picker", () => ({
  IconPicker: ({ onChange }: { onChange: (value: string) => void }) => <button type="button" onClick={() => onChange("chosen-manual-icon")}>Choose emoji</button>,
}));
vi.mock("@/components/ui/primitives", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/components/ui/primitives")>();
  return {
    ...actual,
    CustomSelect: ({
      onCreateOption,
      onOpen,
      placeholder,
    }: {
      onCreateOption?: (value: string) => Promise<void>;
      onOpen?: () => void;
      placeholder?: string;
    }) => (
      <>
        <button type="button" aria-label={placeholder} onClick={onOpen}>
          {placeholder}
        </button>
        {onCreateOption ? (
          <button
            type="button"
            onClick={async () => {
              try {
                await onCreateOption("https://t.me/+new-link");
              } catch {
                // The mutation owns the visible error state.
              }
            }}
          >
            Register invite link
          </button>
        ) : null}
      </>
    ),
  };
});
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({
    pushToast: mocks.pushToast,
    startOperation: mocks.startOperation,
  }),
}));

function renderModal(
  onRegisterPendingChange = vi.fn(),
  channel = { id: "channel-1", title: "Business" } as never,
) {
  const onDraftChange = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ChannelPresentationSettingsModal
        channel={channel}
        onClose={vi.fn()}
        embedded
        draft={createChannelSettingsDraft(channel)}
        onDraftChange={onDraftChange}
        onRegisterPendingChange={onRegisterPendingChange}
      />
    </QueryClientProvider>,
  );
  return { onDraftChange };
}

describe("ChannelPresentationSettingsModal", () => {
  beforeEach(() => {
    mocks.registerInviteLink.mockReset();
    mocks.inviteLinkAccounts.mockReset().mockResolvedValue([{ sourceId: "system-bot-production", displayName: "Nexeloq", role: "ADMIN", canCreate: true }]);
    mocks.createInviteLink.mockReset().mockResolvedValue({ id: "new-bot-link", telegramChannelId: "channel-1", name: "Settings link", url: "https://t.me/+newbot" });
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    mocks.getAllInviteLinks.mockReset().mockResolvedValue([]);
    mocks.getInitialInviteLink.mockReset().mockResolvedValue([]);
    mocks.startOperation.mockReset().mockReturnValue({
      succeed: mocks.succeed,
      fail: mocks.fail,
    });
    mocks.succeed.mockReset();
    mocks.fail.mockReset();
    mocks.updateQuiet.mockReset().mockResolvedValue({ id: "channel-1" });
    mocks.pushToast.mockReset();
  });

  it("creates a channel setting link through Nexeloq and selects it", async () => {
    const { onDraftChange } = renderModal();
    fireEvent.click(screen.getAllByRole("button", { name: "Create a new invite link" })[0]);
    fireEvent.change(screen.getByPlaceholderText("e.g. Mutual promotion October"), { target: { value: "Settings link" } });
    const create = screen.getByRole("button", { name: "Create and select" });
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    await waitFor(() => expect(mocks.createInviteLink).toHaveBeenCalledWith("channel-1", expect.objectContaining({ mtprotoAccountId: "system-bot-production" })));
    await waitFor(() => expect(onDraftChange).toHaveBeenCalledWith({ publicInviteLinkId: "new-bot-link" }));
  });

  it("edits the short channel description in Appearance", () => {
    const { onDraftChange } = renderModal();

    fireEvent.change(
      screen.getByPlaceholderText(
        "A short description shown in generated channel lists",
      ),
      { target: { value: "A concise business channel" } },
    );

    expect(onDraftChange).toHaveBeenCalledWith({
      description: "A concise business channel",
    });
    expect(
      screen.getByPlaceholderText(
        "A short description shown in generated channel lists",
      ).tagName,
    ).toBe("TEXTAREA");
    expect(screen.getByText("Invite link for Folders")).toBeInTheDocument();
    expect(screen.getByText("Invite link for bot")).toBeInTheDocument();
    expect(screen.getByText("Invite link for newsletter")).toBeInTheDocument();
    expect(
      screen.getByText("Invite link for audience transfer"),
    ).toBeInTheDocument();
  });

  it("marks the six setup links as required and leaves Folders optional", () => {
    renderModal();

    for (const label of [
      "Public channel link",
      "Main invite link",
      "Invite link for VP",
      "Invite link for bot",
      "Invite link for newsletter",
      "Invite link for audience transfer",
    ]) {
      expect(screen.getByText(label)).toHaveTextContent(`${label}*`);
    }

    expect(screen.getByText("Invite link for Folders")).toHaveTextContent(
      /^Invite link for Folders$/,
    );
  });

  it("marks only an explicit picker choice as dirty in the embedded draft", () => {
    const { onDraftChange } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Choose emoji" }));
    expect(onDraftChange).toHaveBeenCalledWith({ presentationIconId: "chosen-manual-icon", presentationIconDirty: true });
  });

  it.each([false, true])("standalone save includes the icon only after an explicit picker choice (changed=%s)", async (changed) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}>
      <ChannelPresentationSettingsModal channel={{ id: "channel-1", title: "Science", isActive: true }} onClose={vi.fn()} />
    </QueryClientProvider>);
    if (changed) fireEvent.click(screen.getByRole("button", { name: "Choose emoji" }));
    fireEvent.change(screen.getByPlaceholderText("A short description shown in generated channel lists"), { target: { value: "Description changed while avatar generated" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.updateQuiet).toHaveBeenCalled());
    const payload = mocks.updateQuiet.mock.calls[0][1];
    expect(payload.shortDescription).toBe("Description changed while avatar generated");
    if (changed) expect(payload.presentationIconId).toBe("chosen-manual-icon");
    else expect(payload).not.toHaveProperty("presentationIconId");
  });

  it("keeps legacy purpose links when a new primary link is chosen", () => {
    expect(
      selectPrimaryInviteLink(["old-folder", "older-folder"], "new-folder"),
    ).toEqual(["new-folder", "old-folder", "older-folder"]);
    expect(selectPrimaryInviteLink(["old-folder"], "")).toEqual([]);
  });

  it.each([
    ["Invite link for bot", "botInviteLinkId"],
    ["Invite link for newsletter", "broadcastInviteLinkId"],
    ["Invite link for audience transfer", "audienceTransferInviteLinkId"],
  ])("verifies and selects a pasted link in %s", async (label, field) => {
    mocks.registerInviteLink.mockResolvedValue({ id: "verified-link" });
    const { onDraftChange } = renderModal();
    const fieldElement = screen.getByText(label).parentElement!;
    await userEvent.click(
      within(fieldElement).getByRole("button", {
        name: "Register invite link",
      }),
    );
    expect(mocks.registerInviteLink).toHaveBeenCalledWith(
      "channel-1",
      "https://t.me/+new-link",
    );
    await waitFor(() =>
      expect(onDraftChange).toHaveBeenCalledWith({ [field]: "verified-link" }),
    );
  });

  it("hydrates saved invite-link purposes when the channel card is compact", async () => {
    mocks.getInitialInviteLink.mockResolvedValue([
      {
        id: "link-main",
        name: "Main",
        url: "https://t.me/+main",
        isDefaultForChannel: true,
      },
      {
        id: "link-bot",
        name: "Bot",
        url: "https://t.me/+bot",
        isDefaultForBot: true,
      },
      {
        id: "link-folder",
        name: "Folder",
        url: "https://t.me/+folder",
        isDefaultForFolders: true,
      },
      {
        id: "link-broadcast",
        name: "Broadcast",
        url: "https://t.me/+broadcast",
        isDefaultForBroadcast: true,
      },
      {
        id: "link-transfer",
        name: "Audience transfer",
        url: "https://t.me/+transfer",
        isDefaultForAudienceTransfer: true,
      },
      {
        id: "link-vp",
        name: "VP",
        url: "https://t.me/+vp",
        isDefaultForMutualPromotion: true,
      },
    ]);

    const { onDraftChange } = renderModal();

    await waitFor(() =>
      expect(onDraftChange).toHaveBeenCalledWith({
        defaultInviteLinkId: "link-main",
        botInviteLinkId: "link-bot",
        broadcastInviteLinkId: "link-broadcast",
        audienceTransferInviteLinkId: "link-transfer",
        folderDefaultInviteLinkIds: ["link-folder"],
        mutualPromotionInviteLinkIds: ["link-vp"],
      }),
    );
    expect(mocks.getInitialInviteLink).toHaveBeenCalledWith(
      "channel-1",
      undefined,
      [],
    );
    expect(mocks.getAllInviteLinks).not.toHaveBeenCalled();

    await userEvent.click(
      screen.getByRole("button", { name: "Select bot link" }),
    );
    await waitFor(() =>
      expect(mocks.getAllInviteLinks).toHaveBeenCalledWith("channel-1", {}),
    );
  });

  it("shows no loading alert while registering and one success alert when it succeeds", async () => {
    let resolveRegistration!: (value: { id: string }) => void;
    mocks.registerInviteLink.mockReturnValue(
      new Promise((resolve) => {
        resolveRegistration = resolve;
      }),
    );
    const pending = vi.fn();
    const { onDraftChange } = renderModal(pending);

    await userEvent.click(
      screen.getAllByRole("button", { name: "Register invite link" })[0],
    );
    expect(pending).toHaveBeenCalledWith(true);
    expect(mocks.startOperation).not.toHaveBeenCalled();
    expect(mocks.pushToast).not.toHaveBeenCalled();

    resolveRegistration({ id: "invite-1" });
    await waitFor(() =>
      expect(mocks.pushToast).toHaveBeenCalledWith(
        "Invite link added successfully.",
        "success",
      ),
    );
    expect(mocks.pushToast).toHaveBeenCalledTimes(1);
    expect(onDraftChange).toHaveBeenCalledWith({
      publicInviteLinkId: "invite-1",
    });
    expect(pending).toHaveBeenLastCalledWith(false);
  });

  it("shows one error alert when registration fails", async () => {
    mocks.registerInviteLink.mockRejectedValue(new Error("Telegram failed"));
    const pending = vi.fn();
    renderModal(pending);

    await userEvent.click(
      screen.getAllByRole("button", { name: "Register invite link" })[0],
    );

    await waitFor(() =>
      expect(mocks.pushToast).toHaveBeenCalledWith(
        "The invite link could not be verified with Telegram.",
        "error",
      ),
    );
    expect(mocks.startOperation).not.toHaveBeenCalled();
    expect(pending).toHaveBeenLastCalledWith(false);
  });

  function StatefulModal({ onClose }: { onClose: () => void }) {
    const channel = { id: "channel-1", title: "Business" } as never;
    const [draft, setDraft] = useState(() => createChannelSettingsDraft(channel));
    return (
      <ChannelPresentationSettingsModal
        channel={channel}
        onClose={onClose}
        draft={draft}
        onDraftChange={(patch) => setDraft((current) => ({ ...current, ...patch }))}
      />
    );
  }

  function renderStandalone(onClose: () => void) {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <StatefulModal onClose={onClose} />
      </QueryClientProvider>,
    );
  }

  it("standalone save shows the body loader and closes on success without a loading toast", async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mocks.updateQuiet.mockReset().mockImplementation(
      () => new Promise((res) => (resolve = res)),
    );
    const onClose = vi.fn();
    renderStandalone(onClose);

    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(document.querySelector("[data-modal-loader]")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(mocks.startOperation).not.toHaveBeenCalled();

    resolve({ id: "channel-1" });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(mocks.pushToast).toHaveBeenCalledWith(
      "Channel appearance saved",
      "success",
    );
  });

  it("standalone save error shows one alert, keeps the window open without a loader", async () => {
    mocks.updateQuiet.mockReset().mockRejectedValue(new Error("offline"));
    const onClose = vi.fn();
    renderStandalone(onClose);

    const description = screen.getByPlaceholderText(
      "A short description shown in generated channel lists",
    );
    await userEvent.type(description, "Typed text");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(mocks.pushToast).toHaveBeenCalledWith("offline", "error"),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector("[data-modal-loader]")).toBeNull();
    expect(
      screen.getByPlaceholderText(
        "A short description shown in generated channel lists",
      ),
    ).toHaveValue("Typed text");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });
});
