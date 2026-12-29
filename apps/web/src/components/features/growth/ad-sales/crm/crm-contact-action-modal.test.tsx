import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CrmContactDetail } from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { iconsApi } from "@/lib/api";
import { ToastProvider } from "@/providers/toast-provider";
import {
  CrmContactActionModal,
  type CrmContactAction,
} from "./crm-contact-action-modal";

const mocks = vi.hoisted(() => ({
  getContact: vi.fn(),
  getChatContext: vi.fn(),
  listConversations: vi.fn(),
  updateContact: vi.fn(),
  me: vi.fn(),
  members: vi.fn(),
  listSalesPage: vi.fn(),
  listChannels: vi.fn(),
  leadPreparations: vi.fn(),
  push: vi.fn(),
}));

const design = vi.hoisted(() => ({ value: "classic" }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: design.value } }) }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock("@/lib/features/growth/telegram-crm-api", () => ({
  telegramCrmApi: {
    getContact: mocks.getContact,
    getChatContext: mocks.getChatContext,
    listConversations: mocks.listConversations,
    updateContact: mocks.updateContact,
  },
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  authApi: { me: mocks.me },
  iconsApi: {
    get: vi.fn(),
    list: vi.fn().mockResolvedValue([]),
    createEmoji: vi.fn(),
    createCustom: vi.fn(),
    createTemporaryImage: vi.fn(),
    upload: vi.fn(),
  },
  workspaceMembersApi: { select: mocks.members },
  telegramAdSalesApi: {
    getAdvertiser: vi.fn().mockResolvedValue({ contacts: [] }),
    addAdvertiserContact: vi.fn(),
    setPrimaryAdvertiserContact: vi.fn(),
    listSalesPage: mocks.listSalesPage,
    deleteSale: vi.fn(),
  },
  telegramChannelsApi: { select: mocks.listChannels },
}));

vi.mock("@/lib/features/growth/lead-preparation-api", () => ({
  leadPreparationApi: { contact: mocks.leadPreparations },
}));

vi.mock("./crm-conversations", () => ({
  CrmConversations: () => <div>Conversation content</div>,
  CrmConversationsSkeleton: () => <div>Loading conversation</div>,
}));

const contact: CrmContactDetail = {
  id: "contact-1",
  workspaceId: "workspace-1",
  displayName: "Ada Client",
  companyName: "Analytical Engines",
  telegramUsername: "ada",
  phone: "+123",
  email: "ada@example.com",
  website: null,
  description: "Returning customer",
  source: "Telegram",
  stage: "CUSTOMER",
  ownerMemberId: "member-1",
  lastContactAt: null,
  lastInboundAt: null,
  lastOutboundAt: null,
  lastPurchaseAt: null,
  nextContactAt: null,
  archivedAt: null,
  activeDealCount: 0,
  createdAt: "2026-08-01T10:00:00.000Z",
  updatedAt: "2026-08-01T10:00:00.000Z",
  ownerMember: {
    id: "member-1",
    name: "Owner",
    email: null,
    avatarPresentation: null,
  },
  peers: [
    {
      id: "peer-1",
      telegramUserId: "42",
      username: "ada",
      firstName: "Ada",
      lastName: null,
      photoUrl: null,
    },
  ],
  contactChannels: [],
  conversationAccounts: [
    {
      id: "account-1",
      label: "Telegram manager",
      username: "tgManage770",
      photoUrl: "https://cdn.example/manager.jpg",
    },
  ],
  unreadCount: 0,
  tags: [],
  paymentSummary: [],
  counts: { conversations: 0, deals: 0, openTasks: 0, activities: 0 },
};

function renderModal(action: CrmContactAction = "info", onClose = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <CrmContactActionModal
          contactId="contact-1"
          action={action}
          onClose={onClose}
        />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("CrmContactActionModal", () => {
  beforeEach(() => {
    mocks.leadPreparations
      .mockReset()
      .mockResolvedValue({ items: [], nextCursor: null, hasMore: false });
    mocks.getContact.mockReset().mockResolvedValue(contact);
    mocks.getChatContext.mockReset().mockResolvedValue(contact);
    mocks.listConversations.mockReset().mockResolvedValue({
      items: [],
      pagination: {
        page: 1,
        pageSize: 50,
        totalItems: 0,
        totalPages: 0,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    });
    mocks.updateContact.mockReset().mockResolvedValue(contact);
    mocks.me.mockReset().mockResolvedValue({
      user: { id: "user-1", name: "Owner", email: "owner@example.com" },
      workspace: {
        id: "workspace-1",
        name: "Workspace",
        role: "OWNER",
        access: { isOwner: true, permissionKeys: [] },
      },
    });
    mocks.members.mockReset().mockResolvedValue([]);
    mocks.listSalesPage.mockReset().mockResolvedValue({
      items: [],
      pagination: {
        page: 1,
        pageSize: 25,
        totalItems: 0,
        totalPages: 0,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    });
    mocks.listChannels.mockReset().mockResolvedValue([]);
  });

  it("saves the client only after the new avatar emoji", async () => {
    vi.mocked(iconsApi.createEmoji).mockReturnValue(new Promise(() => {}));
    renderModal();
    const save = await screen.findByRole("button", { name: "Save changes" });
    fireEvent.click(screen.getByRole("button", { name: "Contact avatar" }));
    fireEvent.click(await screen.findByTitle("grinning face"));
    await waitFor(() => expect(save).toBeDisabled());
  });

  it("opens Discovery acquisition evidence explicitly without a per-card fetch", async () => {
    renderModal();
    const open = await screen.findByRole("button", {
      name: "AI-discovered sources and prepared offers",
    });
    expect(mocks.leadPreparations).not.toHaveBeenCalled();
    fireEvent.click(open);
    await screen.findByText("No linked Discovery evidence.");
    expect(mocks.leadPreparations).toHaveBeenCalledWith(
      "contact-1",
      expect.any(AbortSignal),
    );
  });

  it("opens one focused client function without a nested tab bar", async () => {
    renderModal();

    expect(
      await screen.findByRole("dialog", {
        name: /Ada Client\s*·\s*Contact info/,
      }),
    ).toBeTruthy();
    expect(screen.getByDisplayValue("ada@example.com")).toBeTruthy();
    expect(screen.queryByRole("tablist")).toBeNull();

    expect(screen.queryByText("CUSTOMER")).toBeNull();
  });

  it("edits and saves contact information", async () => {
    renderModal();

    const phone = await screen.findByLabelText("Phone");
    fireEvent.change(phone, { target: { value: "+456" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(mocks.updateContact).toHaveBeenCalledWith(
        "contact-1",
        expect.objectContaining({ phone: "+456" }),
      ),
    );
  });

  it("shows the body loader while saving, closes on success and stays open with data on failure", async () => {
    let finish!: (value: unknown) => void;
    mocks.updateContact.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const onClose = vi.fn();
    renderModal("info", onClose);
    fireEvent.change(await screen.findByLabelText("Phone"), { target: { value: "+456" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("status", { name: "Processing" })).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("Saving…")).toBeNull();
    finish(contact);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it("keeps the window open with the entered data when saving fails", async () => {
    mocks.updateContact.mockRejectedValueOnce(new Error("boom"));
    const onClose = vi.fn();
    renderModal("info", onClose);
    fireEvent.change(await screen.findByLabelText("Phone"), { target: { value: "+789" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect((await screen.findAllByText("Contact changes could not be saved.")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("status", { name: "Processing" })).toBeNull();
    expect(screen.getByLabelText("Phone")).toHaveValue("+789");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("uses the shared Deals table filtered to the selected contact", async () => {
    renderModal("deals");

    expect(screen.queryByText("All deals")).not.toBeInTheDocument();
    expect(
      await screen.findByRole("columnheader", { name: "Client" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Placement" }),
    ).toBeInTheDocument();
    expect(mocks.listSalesPage).toHaveBeenCalledWith(
      expect.objectContaining({ advertiserId: "contact-1" }),
      expect.any(AbortSignal),
    );
  });

  it.each([["v2", 0], ["classic", 1]])("heads the %s client window with the client's picture and %i general icons", async (value, icons) => {
    design.value = value;
    try {
      renderModal("info");
      const dialog = await screen.findByRole("dialog", { name: "Ada Client · Contact info" });
      expect(dialog.querySelectorAll('[data-modal-title-icon="true"]')).toHaveLength(icons);
      // A long name gives way, so the window's own name stays readable next to the close button.
      expect(screen.getByText("Ada Client", { selector: "h3 span" })).toHaveClass("truncate");
    } finally {
      design.value = "classic";
    }
  });

  it("keeps a recoverable error state inside the modal", async () => {
    mocks.getContact.mockRejectedValueOnce(new Error("offline"));
    renderModal();

    expect(
      await screen.findByText("Contact could not be loaded."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("shows paired client and MTProto avatars as the top chat switcher", async () => {
    const secondContact: CrmContactDetail = {
      ...contact,
      id: "contact-2",
      displayName: "Grace Client",
      telegramUsername: "grace",
      peers: [
        {
          ...contact.peers[0],
          id: "peer-2",
          username: "grace",
          photoUrl: "https://cdn.example/grace.jpg",
        },
      ],
      conversationAccounts: [
        {
          id: "account-2",
          label: "Second manager",
          username: "manager_two",
          photoUrl: "https://cdn.example/manager-two.jpg",
        },
      ],
    };
    mocks.getChatContext.mockImplementation((contactId: string) =>
      Promise.resolve(contactId === secondContact.id ? secondContact : contact),
    );
    const onSelectChat = vi.fn();
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    render(
      <QueryClientProvider client={client}>
        <CrmContactActionModal
          contactId="contact-1"
          action="conversations"
          chatContactIds={["contact-1", "contact-2"]}
          onSelectChat={onSelectChat}
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const adaChat = await screen.findByRole("button", {
      name: "Open chat Ada Client via @tgManage770",
    });
    expect(
      screen.getByRole("dialog", { name: "Contact conversations" }),
    ).toHaveClass("w-[min(640px,calc(100vw-2rem))]");
    const graceChat = await screen.findByRole("button", {
      name: "Open chat Grace Client via @manager_two",
    });
    expect(adaChat.querySelectorAll("img")).toHaveLength(2);
    expect(graceChat.querySelectorAll("img")).toHaveLength(2);
    expect(screen.queryByText(/Ada Client · Chat/)).not.toBeInTheDocument();
    expect(mocks.getContact).not.toHaveBeenCalled();
    expect(mocks.listConversations).toHaveBeenCalledWith(
      {
        contactId: "contact-1",
        page: 1,
        pageSize: 50,
        state: "ACTIVE",
      },
      expect.any(AbortSignal),
    );

    fireEvent.click(graceChat);
    expect(onSelectChat).toHaveBeenCalledWith("contact-2");
  });

  it("shows the contact avatar from the list immediately while chat context loads", () => {
    mocks.getChatContext.mockReturnValue(new Promise(() => undefined));
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    render(
      <QueryClientProvider client={client}>
        <CrmContactActionModal
          contactId="contact-1"
          action="conversations"
          chatContactIds={["contact-1"]}
          chatPreviews={{
            "contact-1": {
              id: "contact-1",
              displayName: "Ada Client",
              telegramUsername: "ada",
              photoUrl: "https://cdn.example/ada.jpg",
            },
          }}
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByRole("img", { name: "Ada Client" })).toHaveAttribute(
      "src",
      "https://cdn.example/ada.jpg",
    );
    expect(screen.getByText("MTP")).toBeInTheDocument();
  });

  it("minimizes from the header or outside click and closes separately", async () => {
    const onMinimize = vi.fn();
    const onClose = vi.fn();
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    render(
      <QueryClientProvider client={client}>
        <CrmContactActionModal
          contactId="contact-1"
          action="conversations"
          onMinimize={onMinimize}
          onClose={onClose}
        />
      </QueryClientProvider>,
    );

    await screen.findByRole("dialog", { name: "Contact conversations" });
    fireEvent.click(screen.getByTitle("Minimize chat"));
    expect(onMinimize).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getAllByRole("button", { name: "Minimize chat" })[0],
    );
    expect(onMinimize).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole("button", { name: "Close current chat" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
