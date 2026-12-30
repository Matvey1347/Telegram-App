import type { ComponentProps } from "react";
import { BackgroundModalMount, BackgroundModalProvider } from "@/providers/background-modal-provider";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithI18n as render, TestI18nProvider } from "@/test/render-with-i18n";
import { I18nProvider } from "@/providers/i18n-provider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { telegramAdSalesApi } from "@/lib/api";
import { adSaleSeedFromSlot } from "./ad-sale-seed-slot";
import { AdSaleModal, defaultAdSaleAccountId } from "./ad-sale-modal";
import { resolveAdSaleCurrency } from "./ad-sale-placement-draft";
import { getAdSaleCheckoutAttempt, markAdSaleCheckoutUncertain } from "@/lib/features/growth/ad-sale-checkout-attempt";

vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: vi.fn() }),
}));

function renderModal(
  overrides: Partial<ComponentProps<typeof AdSaleModal>> = {},
  hosted = false,
  wrapper = TestI18nProvider,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const props: ComponentProps<typeof AdSaleModal> = {
    open: true,
    onClose: vi.fn(),
    accounts: [
      {
        id: "account-1",
        name: "Operating account",
        currency: "UAH",
        isActive: true,
      },
    ] as never,
    channels: [
      {
        id: "channel-1",
        title: "Example channel",
        photoUrl: "https://example.test/channel.png",
      },
    ] as never,
    networks: [
      {
        id: "network-1",
        name: "Improvement",
        iconPresentation: { type: "unicode", value: "🧘" },
        channels: [{ id: "channel-1" }],
      },
    ] as never,
    productsByChannelId: {
      "channel-1": [
        {
          id: "format-1",
          name: "1/24",
          currency: "UAH",
          defaultPricingMode: "CPM",
          defaultCpm: "100",
          defaultFixedPrice: null,
          minimumPrice: "125",
          estimatedViews: 1_250,
          estimatedPrice: "125",
          isActive: true,
          position: 0,
        },
        {
          id: "format-2",
          name: "1/48",
          currency: "UAH",
          defaultPricingMode: "CPM",
          defaultCpm: "100",
          defaultFixedPrice: null,
          minimumPrice: "250",
          estimatedViews: 2_500,
          estimatedPrice: "250",
          isActive: true,
          position: 1,
        },
      ] as never,
    },
    defaultCurrency: "UAH",
    workspaceTimezone: "Europe/Warsaw",
    initialChannelId: "channel-1",
    onLoadPublishedPosts: vi.fn().mockResolvedValue([]),
    onRequestQuotePreview: vi.fn().mockImplementation((requests) =>
      Promise.resolve({
        items: requests.map(
          (request: { requestId: string; telegramAdProductId?: string }) => ({
            requestId: request.requestId,
            quote: {
              expectedViews:
                request.telegramAdProductId === "format-2" ? 2_500 : 1_250,
              targetCpm: "100",
              recommendedPrice:
                request.telegramAdProductId === "format-2" ? "250" : "125",
              minimumPrice:
                request.telegramAdProductId === "format-2" ? "250" : "125",
              warnings: [],
            },
          }),
        ),
      }),
    ),
    onSearchAdvertisers: vi.fn().mockResolvedValue([]),
    onSubmit: vi.fn().mockResolvedValue({}),
    ...overrides,
  };

  const view = (next = {}) => (
    <QueryClientProvider client={queryClient}>
      {hosted ? <BackgroundModalProvider><BackgroundModalMount id="test-sale" open onClose={props.onClose}><AdSaleModal {...props} {...next} /></BackgroundModalMount></BackgroundModalProvider> : <AdSaleModal {...props} {...next} />}
    </QueryClientProvider>
  );
  const result = render(view(), { wrapper });
  return { ...result, updateProps: (next: Partial<ComponentProps<typeof AdSaleModal>>) => result.rerender(view(next)) };
}

function futureScheduledAt() {
  return new Date(Date.now() + 24 * 60 * 60 * 1_000).toISOString();
}

async function revealPlacements() {
  const button = await screen.findByRole("button", { name: "Show placements" });
  fireEvent.click(button);
}

describe("AdSaleModal", () => {
  // The date picker labels today's cell "<day> (Today)", so tests that pick a
  // day by its plain number depend on the wall clock. Pin "now" to keep them
  // independent of when CI runs. Only Date is faked; timers stay real.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-06-15T12:00:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps client fields in two columns for sales and leads", () => {
    renderModal();
    const grid = screen.getByRole("textbox", { name: "Telegram username" }).closest(".grid");
    expect(grid).toHaveClass("grid-cols-2");
    fireEvent.click(screen.getByRole("button", { name: "Leads" }));
    expect(screen.getByRole("textbox", { name: "Telegram username" }).closest(".grid")).toHaveClass("grid-cols-2");
    expect(screen.getByLabelText("Price per lead").closest(".col-span-2")).not.toBeNull();
  });

  it("shows the body loader and disables the footer while the sale is being created", () => {
    renderModal({ busy: true });
    const dialog = screen.getByRole("dialog", { name: "New ad sale" });
    expect(within(dialog).getByRole("status", { name: /processing/i })).toBeInTheDocument();
    const create = within(dialog).getByRole("button", { name: "Create sale" });
    expect(create).toBeDisabled();
    expect(create).toHaveAttribute("aria-busy", "true");
    expect(within(dialog).getByRole("button", { name: "Close dialog" })).toBeDisabled();
  });

  it("directs uncertain checkouts to the sales list and prevents resubmission after reopening", async () => {
    sessionStorage.clear();
    const key = getAdSaleCheckoutAttempt();
    const onSubmit = vi.fn().mockImplementation(async () => {
      markAdSaleCheckoutUncertain();
      throw new Error("Request timed out");
    });
    const modal = renderModal({ onSubmit, initialScheduledAt: futureScheduledAt() });
    fireEvent.click(screen.getByRole("button", { name: "External channels" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Client contact" }), { target: { value: "client@example.com" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Channel owner" }), { target: { value: "@publisher" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Amount received" }), { target: { value: "180" } });
    const submit = screen.getByRole("button", { name: "Create sale" });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    expect(await screen.findByText(/sale may have been created/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /view sales/i })).toHaveAttribute("href", "/ad-sales/sales");
    expect(screen.getByRole("button", { name: "Create sale" })).toBeDisabled();
    modal.updateProps({ open: false });
    modal.updateProps({ open: true });
    expect(await screen.findByText(/sale may have been created/i)).toBeInTheDocument();
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(getAdSaleCheckoutAttempt()).toBe(key);
    fireEvent.click(screen.getByRole("button", { name: "Start a different sale" }));
    expect(screen.getByRole("button", { name: "External channels" })).toHaveAttribute("aria-pressed", "false");
    expect(getAdSaleCheckoutAttempt()).not.toBe(key);
    sessionStorage.clear();
  });

  it("shows the failed step when the server reports a partially completed sale", async () => {
    sessionStorage.clear();
    const onSubmit = vi.fn().mockImplementation(async () => {
      markAdSaleCheckoutUncertain();
      throw new Error("CREATE_POST: post creation failed");
    });
    renderModal({ onSubmit, initialScheduledAt: futureScheduledAt() });
    fireEvent.click(screen.getByRole("button", { name: "External channels" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Client contact" }), { target: { value: "client@example.com" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Channel owner" }), { target: { value: "@publisher" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Amount received" }), { target: { value: "180" } });
    const submit = screen.getByRole("button", { name: "Create sale" });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    expect(await screen.findAllByText("CREATE_POST: post creation failed")).not.toHaveLength(0);
    expect(screen.getByRole("link", { name: "View sales" })).toBeInTheDocument();
    sessionStorage.clear();
  });

  it("does not close the new workspace's modal when an earlier submission completes", async () => {
    sessionStorage.clear();
    localStorage.setItem("selected-workspace-id", "workspace-a");
    type SubmitResult = Awaited<ReturnType<ComponentProps<typeof AdSaleModal>["onSubmit"]>>;
    let resolve!: (value: SubmitResult) => void;
    const onSubmit = vi.fn(() => new Promise<SubmitResult>((done) => { resolve = done; }));
    const onClose = vi.fn();
    renderModal({ onSubmit, onClose, initialScheduledAt: futureScheduledAt() });
    fireEvent.click(screen.getByRole("button", { name: "External channels" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Client contact" }), { target: { value: "client@example.com" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Channel owner" }), { target: { value: "@publisher" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Amount received" }), { target: { value: "180" } });
    const submit = screen.getByRole("button", { name: "Create sale" });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    localStorage.setItem("selected-workspace-id", "workspace-b");
    await act(async () => { resolve({ sale: {} as never }); });
    expect(onClose).not.toHaveBeenCalled();
    localStorage.removeItem("selected-workspace-id");
  });

  it("keeps the form usable after a checkout error and clears the error on reopening", async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error("Request timed out"));
    const modal = renderModal({ onSubmit, initialScheduledAt: futureScheduledAt() });
    fireEvent.click(screen.getByRole("button", { name: "External channels" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Client contact" }), { target: { value: "client@example.com" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Channel owner" }), { target: { value: "@publisher" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Amount received" }), { target: { value: "180" } });
    const submit = screen.getByRole("button", { name: "Create sale" });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    expect((await screen.findAllByText("Request timed out")).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Retry sale creation" })).toBeEnabled();
    modal.updateProps({ open: false });
    modal.updateProps({ open: true });
    await waitFor(() => expect(screen.queryAllByText("Request timed out")).toHaveLength(0));
  });

  it("records the client, owner and received amount for external channels without scheduling", async () => {
    const onSubmit = vi.fn().mockResolvedValue({});
    renderModal({ onSubmit, workspaceTimezone: "UTC" });
    const channelChoice = screen.getByRole("group", { name: "Channels used for the sale" });
    expect(channelChoice.compareDocumentPosition(screen.getByText("Client and sale origin")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const myChannels = screen.getByRole("button", { name: "My channels" });
    const externalChannels = screen.getByRole("button", { name: "External channels" });
    expect(myChannels).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(externalChannels);
    expect(externalChannels).toHaveAttribute("aria-pressed", "true");
    expect(myChannels).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByText("Where and when will it run?")).not.toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Financial transaction" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Client contact" }), { target: { value: "client@example.com" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Channel owner" }), { target: { value: "@publisher" } });
    const amount = screen.getByRole("textbox", { name: "Amount received" });
    fireEvent.change(amount, { target: { value: "12.345" } });
    const submit = screen.getByRole("button", { name: "Create sale" });
    expect(submit).toBeDisabled();
    fireEvent.change(amount, { target: { value: "125,50" } });
    const datePicker = screen.getByRole("button", { name: "Select Payment date" });
    const [, month, year] = datePicker.textContent!.trim().split(".");
    fireEvent.click(datePicker);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Select start date" })).getByRole("button", { name: /^15(?: |$)/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Payment time" }), { target: { value: "09:30" } });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      externalChannelOwner: "@publisher",
      advertiserContact: "client@example.com",
      createAdvertiser: true,
      paymentAmount: 125.5,
      paymentPaidAt: `${year}-${month}-15T09:30:00.000Z`,
      accountId: expect.any(String),
      financeSkipped: false,
      placements: [],
    })));
  });
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("preserves checkout input when asynchronous bot workspace metadata changes", async () => {
    window.localStorage.setItem("selected-workspace-id", "website-workspace");
    const { updateProps } = renderModal({ initialChannelId: null });
    fireEvent.click(screen.getByRole("button", { name: /^Channels$/ }));
    fireEvent.click(screen.getByText("Client and sale origin", { exact: true }));
    fireEvent.change(screen.getByLabelText("Telegram username"), { target: { value: "checkout_client" } });
    updateProps({ systemBotWorkspaceId: "other-bot-workspace" });
    expect(screen.getByLabelText("Telegram username")).toHaveValue("checkout_client");
    expect(screen.getByRole("button", { name: "Choose channels" })).toBeVisible();
    await waitFor(() => expect(window.localStorage.getItem("telegram-ad-sales:draft:website-workspace")).toContain("checkout_client"));
    expect(window.localStorage.getItem("telegram-ad-sales:draft:other-bot-workspace")).toBeNull();
  });

  it("starts a sale at the local day and time of the chosen place", async () => {
    const onRequestQuotePreview = vi.fn().mockResolvedValue({ items: [] });
    // 23:30 UTC is already the next day in Warsaw.
    const seed = adSaleSeedFromSlot({ channelId: "channel-1", at: "2026-06-20T23:30:00.000Z" }, "Europe/Warsaw");
    renderModal({ initialChannelId: seed.channelId, initialScheduledAt: seed.scheduledAt, initialTime: seed.time, onRequestQuotePreview });
    await waitFor(() => expect(onRequestQuotePreview).toHaveBeenCalled());
    expect(onRequestQuotePreview.mock.lastCall![0]).toEqual([
      expect.objectContaining({ telegramChannelId: "channel-1", scheduledAt: "2026-06-20T23:30:00.000Z" }),
    ]);
  });

  it("starts a sale on the chosen day with the channels still to choose", async () => {
    const onRequestQuotePreview = vi.fn().mockResolvedValue({ items: [] });
    const seed = adSaleSeedFromSlot({ channelId: null, day: "2099-12-26" }, "Europe/Warsaw");
    renderModal({ initialChannelId: seed.channelId, initialScheduledAt: seed.scheduledAt, initialTime: seed.time, onRequestQuotePreview });
    fireEvent.click(screen.getByRole("button", { name: "Choose network" }));
    fireEvent.click(await screen.findByRole("button", { name: /Improvement/ }));
    await waitFor(() => expect(onRequestQuotePreview).toHaveBeenCalled());
    expect(onRequestQuotePreview.mock.lastCall![0]).toEqual([
      expect.objectContaining({ telegramChannelId: "channel-1", scheduledAt: "2099-12-26T11:00:00.000Z" }),
    ]);
  });

  it("does not persist an untouched prop-seeded sale", async () => {
    const onRequestQuotePreview = vi.fn().mockResolvedValue({ items: [] });
    renderModal({
      initialChannelId: "channel-1",
      initialScheduledAt: futureScheduledAt(),
      initialAdvertiser: {
        id: "advertiser-1",
        telegramUsername: "@seeded_client",
      } as never,
      onRequestQuotePreview,
    });

    await waitFor(() => expect(onRequestQuotePreview).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        window.localStorage.getItem("telegram-ad-sales:draft:default"),
      ).toBeNull(),
    );
  });

  it("keeps the placement list collapsed and uses compact post and action controls", async () => {
    renderModal({ savedDrafts: [{ id: "draft-1", title: "Draft", payload: {} }] as never, onSaveDraft: vi.fn() });

    expect(await screen.findByRole("button", { name: "Show placements" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Actions for/ })).toBeNull();
    expect(screen.queryByText("How should we handle the advertising post?")).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    const save = screen.getByRole("button", { name: "Save draft" });
    const create = screen.getByRole("button", { name: "Create sale" });
    expect(save.querySelector("svg")).toBeInTheDocument();
    expect(save.closest("footer")).toContainElement(create);
    expect(save.parentElement).toBe(create.parentElement);
    expect(screen.getByRole("switch", { name: "Advertising post" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("switch", { name: "Advertising post" }).querySelector("[data-shared-switch]"))
      .toHaveClass("bg-emerald-600");
  });

  it("switches to an existing repeat client when their username is entered", async () => {
    const onSearchAdvertisers = vi.fn().mockResolvedValue([
      {
        id: "client-returning",
        displayName: "Returning client",
        telegramUsername: "@returning_123",
        totalSalesCount: 2,
      },
    ]);
    renderModal({ onSearchAdvertisers });

    fireEvent.change(screen.getByRole("textbox", { name: "Telegram username" }), {
      target: { value: "@returning_123" },
    });

    expect(await screen.findByRole("button", { name: "Existing client" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /Repeat sales/ })).toBeInTheDocument();
    expect(onSearchAdvertisers).toHaveBeenCalledWith("returning_123");
  });

  it("preserves a manually selected sale origin when the client resolves", async () => {
    renderModal({
      onSearchAdvertisers: vi.fn().mockResolvedValue([
        {
          id: "client-returning",
          displayName: "Returning client",
          telegramUsername: "@returning_123",
          totalSalesCount: 2,
        },
      ]),
    });

    fireEvent.click(screen.getByRole("button", { name: /New sales/ }));
    fireEvent.click(screen.getByRole("button", { name: /New sales External/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Telegram username" }), {
      target: { value: "@returning_123" },
    });

    expect(await screen.findByRole("button", { name: "Existing client" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sale origin: New sales External" })).toBeInTheDocument();
  });

  it("returns to server drafts and saves subsequent edits to the selected draft", async () => {
    const onSaveDraft = vi.fn().mockResolvedValue("saved-draft-1");
    renderModal({
      savedDrafts: [
        {
          id: "saved-draft-1",
          title: "Existing saved sale",
          payload: { advertiserContact: "@saved_sale", placements: [] },
          createdAt: "2026-11-20T12:00:00Z",
          updatedAt: "2026-11-20T12:00:00Z",
        },
      ] as never,
      onSaveDraft,
    });

    expect(screen.queryByText("Saved drafts")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to saved drafts" }));
    fireEvent.click(screen.getByRole("button", { name: /Continue draft Existing saved sale/i }));
    const save = screen.getByRole("button", { name: "Save draft" });
    fireEvent.click(save);
    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(1));
    fireEvent.click(save);
    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(2));
    expect(onSaveDraft.mock.calls[0][1]).toBe("saved-draft-1");
    expect(onSaveDraft.mock.calls[1][1]).toBe("saved-draft-1");
  });

  it("loads formats for a channel selected only inside the modal", async () => {
    const productLoader = vi
      .spyOn(telegramAdSalesApi, "listProductsByChannels")
      .mockResolvedValue({
        "channel-1": [
          {
            id: "format-sponsored",
            name: "Sponsored post",
            currency: "UAH",
            defaultPricingMode: "FIXED",
            defaultCpm: null,
            defaultFixedPrice: "200",
            minimumPrice: "200",
            estimatedViews: 1_000,
            estimatedPrice: "200",
            isActive: true,
            position: 0,
          },
        ],
      } as never);

    renderModal({ productsByChannelId: {} });

    await waitFor(() =>
      expect(productLoader).toHaveBeenCalledWith(["channel-1"]),
    );
  });

  it("offers to continue an unfinished draft and restores its placement settings", async () => {
    const first = renderModal();
    fireEvent.change(screen.getByLabelText("Time"), {
      target: { value: "18:30" },
    });
    await waitFor(() =>
      expect(
        window.localStorage.getItem("telegram-ad-sales:draft:default"),
      ).toContain("18:30"),
    );
    first.unmount();

    renderModal();
    expect(await screen.findByText("Unfinished Ad Sale draft")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Continue draft/ }));

    expect(screen.getByLabelText("Time")).toHaveValue(
      "18:30",
    );
  });

  it("deletes an unfinished draft when the user chooses to start again", async () => {
    const first = renderModal();
    fireEvent.change(screen.getByLabelText("Time"), {
      target: { value: "18:30" },
    });
    await waitFor(() =>
      expect(window.localStorage.getItem("telegram-ad-sales:draft:default")).toContain("18:30"),
    );
    first.unmount();
    renderModal();

    fireEvent.click(
      await screen.findByRole("button", { name: /Delete draft/ }),
    );

    expect(
      window.localStorage.getItem("telegram-ad-sales:draft:default"),
    ).toBeNull();
    expect(screen.getByText("Placement source")).toBeTruthy();
  });

  it("keeps the old draft when starting another sale", async () => {
    window.localStorage.setItem(
      "telegram-ad-sales:draft:default",
      JSON.stringify({
        version: 1,
        accountId: "account-1",
        networkPricingMode: "total",
        networkTotalPrice: "100",
        placements: [
          {
            key: "placement-1",
            channelId: "channel-1",
            productId: "format-usd",
            agreedPrice: "100",
          },
        ],
      }),
    );
    renderModal({
      defaultCurrency: "UAH",
      productsByChannelId: {
        "channel-1": [
          {
            id: "format-usd",
            name: "1/24",
            currency: "USD",
            isActive: true,
            position: 0,
          },
        ] as never,
      },
    });

    fireEvent.click(await screen.findByRole("button", { name: "Create new" }));

    expect(
      window.localStorage.getItem("telegram-ad-sales:draft:default"),
    ).toContain('"networkTotalPrice":"100"');
    expect(screen.getByText("Placement source")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to saved drafts" }));
    expect(screen.getByText("Saved drafts")).toBeInTheDocument();
    expect(screen.queryByText("Placement source")).toBeNull();
  });

  it("shows only channel avatars in a draft preview with multiple channels", async () => {
    window.localStorage.setItem(
      "telegram-ad-sales:draft:default",
      JSON.stringify({
        version: 1,
        placements: [
          { key: "placement-1", channelId: "channel-1", agreedPrice: "50" },
          { key: "placement-2", channelId: "channel-2", agreedPrice: "50" },
        ],
      }),
    );
    renderModal({
      channels: [
        { id: "channel-1", title: "First channel", photoUrl: null },
        { id: "channel-2", title: "Second channel", photoUrl: null },
      ] as never,
    });

    expect(
      await screen.findByLabelText("2 channels selected"),
    ).toBeInTheDocument();
    expect(screen.queryByText("First channel")).not.toBeInTheDocument();
    expect(screen.queryByText("Second channel")).not.toBeInTheDocument();
  });

  it("defaults to the active financial account assigned to the selected member", () => {
    expect(
      defaultAdSaleAccountId(
        [
          {
            id: "sasha-account",
            assignedMemberId: "member-sasha",
            isActive: true,
          },
          {
            id: "matvii-account",
            assignedMemberId: "member-matvii",
            isActive: true,
          },
        ] as never,
        "member-matvii",
      ),
    ).toBe("matvii-account");
  });

  it("ignores inherited fallback currency when another channel explicitly uses UAH", () => {
    expect(
      resolveAdSaleCurrency({
        channelIds: ["channel-1", "channel-2", "channel-3"],
        channels: [
          { id: "channel-1", adBaseCpm: null, adBaseCurrency: "USD" },
          { id: "channel-2", adBaseCpm: null, adBaseCurrency: "USD" },
          { id: "channel-3", adBaseCpm: 100, adBaseCurrency: "UAH" },
        ],
        placements: [],
        productsByChannelId: {
          "channel-1": [{ currency: "USD" } as never],
          "channel-2": [{ currency: "USD" } as never],
          "channel-3": [{ currency: "USD" } as never],
        },
        fallback: "USD",
      }),
    ).toBe("UAH");
  });

  it("stores the same client and post names whatever the interface language is", async () => {
    const onSubmit = vi.fn().mockResolvedValue({});
    renderModal({ onSubmit }, false, ({ children }) => <I18nProvider initialLocale="ru">{children}</I18nProvider>);

    fireEvent.click(await screen.findByRole("button", { name: "Показать размещения" }));
    await screen.findByText(/1\/24 · 125грн/);
    const create = screen.getByRole("button", { name: "Создать продажу" });
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);

    // The deal card recognizes a sale without a client by this exact name.
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ advertiserId: null, advertiserName: "Direct sale" })));
  });

  it("submits the selected sale origin", async () => {
    const onSubmit = vi.fn().mockResolvedValue({});
    renderModal({ onSubmit });

    expect(screen.getByRole("button", { name: /New sales/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /New sales/ }));
    const repeatOption = await screen.findByRole("button", {
      name: /Repeat sales/,
    });
    expect(repeatOption.textContent).toContain("🔁");
    expect(repeatOption.textContent).not.toContain("Internal");
    expect(repeatOption.textContent).not.toContain("External");
    const externalNewSaleOption = screen.getByRole("button", {
      name: /New sales External/,
    });
    const collaboratorOption = screen.getByRole("button", {
      name: /Collaborator\.pro/,
    });
    expect(collaboratorOption.querySelector("img")?.getAttribute("src")).toBe(
      "https://collaborator.pro/favicon-collaborator.ico",
    );
    const adsellOption = screen.getByRole("button", { name: /adsell\.io/ });
    expect(adsellOption.textContent).not.toContain("External");
    expect(adsellOption.querySelector("img")?.getAttribute("src")).toBe(
      "https://adsell.io/assets/img/favicon.png",
    );
    const telegaOption = screen.getByRole("button", { name: /telega\.io/ });
    expect(telegaOption.querySelector("img")?.getAttribute("src")).toBe(
      "https://telega.io/assets/favicon/apple-icon-57x57-2aeb5d6e58112140bbd8d713400c43578f9d07ecf36346b9d488279db78a4108.png",
    );
    fireEvent.click(externalNewSaleOption);
    await revealPlacements();
    await screen.findByText(/1\/24 · 125грн/);
    await waitFor(() =>
      expect(
        window.localStorage.getItem("telegram-ad-sales:draft:default"),
      ).toContain("DIRECT_EXTERNAL"),
    );
    const createSale = screen.getByRole("button", { name: "Create sale" });
    await waitFor(() => expect(createSale).toBeEnabled());
    fireEvent.click(createSale);

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          origin: "DIRECT_EXTERNAL",
          advertiserId: null,
          advertiserName: "Direct sale",
          createAdvertiser: false,
        }),
      ),
    );
    await waitFor(() =>
      expect(
        window.localStorage.getItem("telegram-ad-sales:draft:default"),
      ).toBeNull(),
    );
  });

  it("blocks checkout when a placement price cannot be converted", async () => {
    renderModal({
      onRequestQuotePreview: vi.fn().mockImplementation((requests) =>
        Promise.resolve({
          items: requests.map((request: { requestId: string }) => ({
            requestId: request.requestId,
            error: {
              code: "RATE_UNAVAILABLE",
              message: "No exchange rate from UAH to USD",
            },
          })),
        }),
      ),
    });

    expect(
      await screen.findByText("No exchange rate from UAH to USD"),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create sale" })).toBeDisabled();
  });

  it("groups optional contact details and shows the network emoji", async () => {
    renderModal();

    expect(screen.queryByText("Sale details")).toBeNull();
    expect(screen.queryByText(/Fill contact and payment once/)).toBeNull();
    const member = screen.getByText("Member");
    const detailsRow = member.parentElement?.parentElement;
    expect(detailsRow?.textContent).toContain("Client");
    expect(detailsRow?.textContent).toContain("Sale origin");
    expect(screen.getByText("Payment and financial tracking")).toBeTruthy();
    expect(screen.getByText("Financial account")).toBeTruthy();
    expect(screen.getByRole("button", { name: "New client" })).toBeTruthy();
    const originHeightWrapper = screen.getByRole("button", {
      name: /New sales/,
    }).parentElement?.parentElement;
    expect(originHeightWrapper).toHaveClass(
      "[&>div>button]:h-[42px]",
      "[&>div>button]:min-h-0",
    );
    expect(screen.queryByText(/Currency is taken automatically/)).toBeNull();
    expect(screen.getByText("Payment and financial tracking").closest("section")?.querySelector('input[inputmode="decimal"]')).toBeInTheDocument();
    expect(
      screen
        .getByRole("button", { name: "Channels" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen.getByRole("button", { name: "Example channel" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Network" }));
    fireEvent.click(screen.getByRole("button", { name: "Choose network" }));
    const networkOption = await screen.findByRole("button", {
      name: /Improvement/,
    });
    expect(networkOption.textContent).toContain("🧘");
    expect(
      screen.queryByRole("button", { name: /Example channel/ }),
    ).toBeNull();
    expect(screen.queryByText(/Expected views:/)).toBeNull();
    expect(screen.queryByText(/Minimum:/)).toBeNull();
    expect(screen.queryByText(/Warning:/)).toBeNull();
  });

  it("submits a managed post draft for a single-channel deal", async () => {
    const onSubmit = vi.fn().mockResolvedValue({});
    renderModal({ onSubmit, initialScheduledAt: futureScheduledAt() });
    await revealPlacements();
    await screen.findByText(/1\/24 · 125грн/);
    expect(
      screen.queryByRole("switch", {
        name: "Use one advertising post for all channels",
      }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Create shared post" }));
    fireEvent.change(screen.getByPlaceholderText(/Write your Telegram post/), {
      target: { value: "Single channel creative" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].placements[0].managedPostDraft).toEqual(
      expect.objectContaining({ text: "Single channel creative" }),
    );
  });

  it("creates a lead deal without origin, price or payment and restores paid mode", async () => {
    const onSubmit = vi.fn().mockResolvedValue({});
    renderModal({ onSubmit });
    const leads = screen.getByRole("button", { name: "Leads" });
    fireEvent.click(leads);
    expect(screen.queryByText("Sale origin")).toBeNull();
    expect(screen.queryByText("Payment and financial tracking")).toBeNull();
    expect(screen.queryByText("Channel sale price")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "My channels" }));
    expect(screen.getByText("Financial account")).toBeTruthy();
    fireEvent.click(leads);
    fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      dealKind: "LEADS", financeSkipped: false, paymentLater: true, accountId: undefined,
      origin: undefined, paymentAmount: undefined, placements: [{ agreedPrice: 0 }],
    });
  });

  it("can defer a lead deal with only the remembered price", async () => {
    const onSubmit = vi.fn().mockResolvedValue({});
    renderModal({ onSubmit });
    fireEvent.click(screen.getByRole("button", { name: "Leads" }));
    expect(screen.getByRole("switch", { name: "Paid later" })).toBeChecked();
    fireEvent.change(screen.getByLabelText("Price per lead"), { target: { value: "2,5" } });
    fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ dealKind: "LEADS", paymentLater: true, leadUnitPrice: 2.5 });
    expect(onSubmit.mock.calls[0][0].leadCount).toBeUndefined();
  });

  it("sends the planned lead price and count, blocks an invalid pair, and sends nothing when left empty", async () => {
    const onSubmit = vi.fn().mockResolvedValue({});
    renderModal({ onSubmit });
    fireEvent.click(screen.getByRole("button", { name: "Leads" }));
    fireEvent.click(screen.getByRole("switch", { name: "Paid later" }));
    fireEvent.change(screen.getByLabelText("Price per lead"), { target: { value: "2,5" } });
    expect((screen.getByRole("button", { name: "Create sale" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Lead count"), { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ dealKind: "LEADS", leadUnitPrice: 2.5, leadCount: 40 });
  });

  it("leaves the planned lead fields out of the payload when they are empty", async () => {
    const onSubmit = vi.fn().mockResolvedValue({});
    renderModal({ onSubmit });
    fireEvent.click(screen.getByRole("button", { name: "Leads" }));
    fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("leadUnitPrice");
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("leadCount");
  });

  it("creates a free deal without showing finance fields or submitting a payment", async () => {
    const onSubmit = vi.fn().mockResolvedValue({});
    renderModal({ onSubmit });

    fireEvent.click(
      screen.getByRole("switch", {
        name: "Financial transaction",
      }),
    );

    expect(screen.queryByText("Financial account")).toBeNull();
    expect(screen.queryByText("Channel sale price")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Create sale" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        financeSkipped: true,
        accountId: undefined,
        paymentAmount: undefined,
      }),
    );
    expect(onSubmit.mock.calls[0][0].placements[0]).toEqual(
      expect.objectContaining({
        agreedPrice: 0,
        recommendedPrice: 0,
        minimumPrice: 0,
      }),
    );
  });

  it("creates a tracking-only deal without submitting a post task", async () => {
    const onSubmit = vi.fn().mockResolvedValue({});
    renderModal({ onSubmit, initialScheduledAt: futureScheduledAt() });
    await revealPlacements();
    await screen.findByText(/1\/24 · 125грн/);
    fireEvent.click(screen.getByRole("switch", { name: "Advertising post" }));
    expect(
      screen.queryByRole("button", { name: "Create shared post" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].placements[0]).toEqual(
      expect.objectContaining({ managedPostDraft: null, telegramPostId: null }),
    );
    // Only the step window asks what to do without a post (#9938).
    expect(onSubmit.mock.calls[0][0].placements[0].postPlan).toBeUndefined();
  });

  it("submits a new client username in canonical Telegram form", async () => {
    const onSubmit = vi.fn().mockResolvedValue({});
    renderModal({ onSubmit });
    fireEvent.change(
      screen.getByRole("textbox", { name: "Telegram username" }),
      {
        target: { value: "Buyer_Name" },
      },
    );
    await revealPlacements();
    await screen.findByText(/1\/24 · 125грн/);
    fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        advertiserTelegram: "@buyer_name",
        createAdvertiser: true,
      }),
    );
  });

  it("keeps network channels and placement settings when switching to channel selection", async () => {
    renderModal({ initialChannelId: null });

    fireEvent.click(screen.getByRole("button", { name: "Choose network" }));
    fireEvent.click(await screen.findByRole("button", { name: /Improvement/ }));
    await revealPlacements();
    await screen.findByText(/1\/24 · 125грн/);

    fireEvent.change(screen.getByLabelText("Time"), {
      target: { value: "18:30" },
    });
    expect(screen.getByText(/· 18:30 · 1\/24/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Channels" }));

    expect(
      screen.getByRole("button", { name: "Example channel" }),
    ).toBeTruthy();
    expect(screen.getByLabelText("Time")).toHaveValue(
      "18:30",
    );
    expect(screen.getByText(/· 18:30 · 1\/24/)).toBeTruthy();
  });

  it("fills the calculated Setup price and refreshes it when the format changes", async () => {
    renderModal();
    await revealPlacements();
    await screen.findByText(/1\/24 · 125грн/);

    fireEvent.change(screen.getByLabelText("Time"), {
      target: { value: "18:30" },
    });
    expect(screen.getByText(/· 18:30 · 1\/24/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Format" }));
    fireEvent.click(await screen.findByRole("option", { name: "1/48" }));

    await screen.findByText(/1\/48 · 250грн/);


    fireEvent.click(screen.getByRole("button", { name: "Format" }));
    expect(screen.getAllByRole("option", { name: "1/48" })).toHaveLength(1);
    // Feeds outside the price list are offered by the v2 windows only.
    expect(screen.queryByRole("option", { name: "1/72" })).toBeNull();
    expect(screen.queryByRole("option", { name: "No auto-delete" })).toBeNull();
  });

  it("uses one converted quote for both totals of a single placement", async () => {
    renderModal({
      accounts: [
        {
          id: "usd-account",
          name: "USD account",
          currency: "USD",
          isActive: true,
        },
      ] as never,
      onRequestQuotePreview: vi.fn().mockImplementation((requests) =>
        Promise.resolve({
          items: requests.map((request: { requestId: string }) => ({
            requestId: request.requestId,
            quote: {
              expectedViews: 2_655,
              targetCpm: "2.68",
              recommendedPrice: "7.12",
              minimumPrice: "3.56",
              currency: "USD",
              warnings: [],
            },
          })),
        }),
      ),
    });

    await revealPlacements();
    await waitFor(() => expect(screen.getAllByText(/7.12 USD/).length).toBeGreaterThan(0));
  });

  it("creates placement rows for every selected date without a separate bulk mode", async () => {
    renderModal({ initialScheduledAt: "2099-08-10T12:00:00.000Z" });

    expect(
      screen.getByRole("button", { name: "Add multiple dates" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add date" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add multiple dates" }));

    fireEvent.change(screen.getByLabelText("Time"), {
      target: { value: "18:30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Format" }));
    fireEvent.click(await screen.findByRole("option", { name: "1/48" }));

    fireEvent.click(screen.getAllByRole("button", { name: "10.08.2099" })[0]);
    fireEvent.click(screen.getAllByRole("button", { name: "11" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Add date" }));
    await revealPlacements();

    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: /Actions for Example channel/ }),
      ).toHaveLength(2),
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Set by date" })[0]);
    fireEvent.change(screen.getByLabelText("Time 2099-08-10"), {
      target: { value: "17:00" },
    });
    expect(screen.getByText(/· 17:00 · 1\/48/)).toBeInTheDocument();
    expect(screen.getByText(/· 18:30 · 1\/48/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Set by date" }));
    fireEvent.click(screen.getByRole("button", { name: "Format 2099-08-10" }));
    fireEvent.click(await screen.findByRole("option", { name: "1/24" }));
    expect(screen.getByText(/· 17:00 · 1\/24/)).toBeInTheDocument();
    expect(screen.getAllByText("Sale total").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "One total" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Per channel" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Bulk sales/ })).toBeNull();
  });

  it("applies a changed date immediately while in the default single-date mode", async () => {
    renderModal();

    await revealPlacements();

    fireEvent.click(
      screen.getAllByRole("button", { name: /\d{2}\.\d{2}\.\d{4}/ })[0],
    );
    fireEvent.click(screen.getAllByRole("button", { name: "11" })[0]);

    expect(
      document.querySelector<HTMLInputElement>("#ad-sale-date-to-add")?.value,
    ).toMatch(/-\d{2}-11$/);
    expect(
      screen.getByRole("button", { name: "Add multiple dates" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add date" })).toBeNull();
    expect(
      screen.getAllByRole("button", { name: /Actions for Example channel/ }),
    ).toHaveLength(1);
  });

  it("applies an existing shared post to a placement added later", async () => {
    const onSubmit = vi.fn().mockResolvedValue({});
    renderModal({
      initialScheduledAt: "2099-08-10T12:00:00.000Z",
      onSubmit,
    });

    fireEvent.click(screen.getByRole("button", { name: "Create shared post" }));
    fireEvent.change(screen.getByPlaceholderText(/Write your Telegram post/), {
      target: { value: "One post for every placement" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add multiple dates" }));
    fireEvent.click(screen.getAllByRole("button", { name: "10.08.2099" })[0]);
    fireEvent.click(screen.getAllByRole("button", { name: "11" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Add date" }));
    await revealPlacements();

    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: /Actions for Example channel/ }),
      ).toHaveLength(2),
    );
    const createSale = screen.getByRole("button", { name: "Create sale" });
    await waitFor(() => expect(createSale).toBeEnabled());
    fireEvent.click(createSale);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(
      onSubmit.mock.calls[0][0].placements.map(
        (placement: { managedPostDraft?: { text: string } }) =>
          placement.managedPostDraft?.text,
      ),
    ).toEqual(["One post for every placement", "One post for every placement"]);
  });

  it("loads published posts on open and uses the selected post time", async () => {
    const onLoadPublishedPosts = vi.fn().mockResolvedValue([
      {
        id: "post-1",
        title: "Published campaign post",
        publishedAt: "2026-08-02T17:00:00+02:00",
      },
    ]);
    renderModal({
      initialScheduledAt: futureScheduledAt(),
      onLoadPublishedPosts,
    });

    await revealPlacements();

    expect(
      await screen.findByRole("button", {
        name: "Actions for Example channel",
      }),
    ).toBeTruthy();
    expect(onLoadPublishedPosts).not.toHaveBeenCalled();
    expect(screen.getAllByDisplayValue("12:00")[0]).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Example channel" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Configurate post" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Select a published post" }),
    );
    expect(onLoadPublishedPosts).toHaveBeenCalledTimes(1);

    const postOption = await screen.findByRole("option", {
      name: /17:00 · Published campaign post/,
    });
    fireEvent.click(postOption);

    expect(screen.getByText(/· 17:00 ·/)).toBeTruthy();
  });

  it("shows the published-post selector immediately for a past placement", async () => {
    const onLoadPublishedPosts = vi.fn().mockResolvedValue([]);
    renderModal({
      initialScheduledAt: "2020-08-25T12:00:00.000Z",
      onLoadPublishedPosts,
    });
    await revealPlacements();

    const postSelector = await screen.findByRole("button", {
      name: "Select a published post",
    });
    expect(
      screen.queryByRole("button", { name: "Configurate post" }),
    ).toBeNull();

    fireEvent.click(postSelector);
    await waitFor(() => expect(onLoadPublishedPosts).toHaveBeenCalledTimes(1));
    expect(onLoadPublishedPosts).toHaveBeenCalledWith(
      expect.objectContaining({
        channelId: "channel-1",
        date: "2020-08-25",
      }),
    );
  });

  it("keeps the post selector available and retries after a loading failure", async () => {
    const onLoadPublishedPosts = vi
      .fn()
      .mockRejectedValue(new Error("Telegram unavailable"));
    renderModal({
      initialScheduledAt: futureScheduledAt(),
      onLoadPublishedPosts,
    });

    await revealPlacements();

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Example channel" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Configurate post" }));
    await screen.findByRole("button", { name: "Select a published post" });
    fireEvent.click(
      screen.getByRole("button", { name: "Select a published post" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("Loading posts...")).toBeNull(),
    );

    expect(onLoadPublishedPosts).toHaveBeenCalledTimes(1);
    fireEvent.click(
      screen.getAllByRole("button", { name: "Select a published post" })[0],
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Select a published post" }),
    );
    await waitFor(() => expect(onLoadPublishedPosts).toHaveBeenCalledTimes(2));
    expect(screen.getAllByText("Advertising post").length).toBeGreaterThan(0);
  });

  it("splits one sold total by expected value and reuses one post across the network", async () => {
    const onSubmit = vi.fn().mockResolvedValue({});
    const onRequestQuotePreview = vi.fn().mockImplementation((requests) =>
      Promise.resolve({
        items: requests.map(
          (request: { requestId: string; telegramChannelId: string }) => ({
            requestId: request.requestId,
            quote: {
              expectedViews:
                request.telegramChannelId === "channel-2" ? 2_000 : 1_000,
              targetCpm:
                request.telegramChannelId === "channel-2" ? "200" : "100",
              recommendedPrice:
                request.telegramChannelId === "channel-2" ? "400" : "100",
              minimumPrice: "0",
              warnings: [],
            },
          }),
        ),
      }),
    );
    const product = {
      id: "format-1",
      name: "No auto-delete",
      currency: "UAH",
      defaultPricingMode: "FIXED",
      defaultCpm: null,
      defaultFixedPrice: "100",
      minimumPrice: "0",
      estimatedViews: 1_000,
      estimatedPrice: "100",
      isActive: true,
      position: 0,
    };
    renderModal({
      initialChannelId: null,
      initialScheduledAt: futureScheduledAt(),
      defaultCurrency: "USD",
      accounts: [
        {
          id: "account-1",
          name: "USD account",
          currency: "USD",
          isActive: true,
        },
      ] as never,
      channels: [
        {
          id: "channel-1",
          title: "Small",
          currentSubscribersCount: 30_000,
          adBaseCpm: 100,
          adBaseCurrency: "UAH",
        },
        {
          id: "channel-2",
          title: "Large",
          currentSubscribersCount: 70_000,
          adBaseCpm: 100,
          adBaseCurrency: "UAH",
        },
      ] as never,
      networks: [
        {
          id: "network-1",
          name: "All channels",
          channels: [{ id: "channel-1" }, { id: "channel-2" }],
        },
      ] as never,
      productsByChannelId: {
        "channel-1": [product],
        "channel-2": [{ ...product, id: "format-2" }],
      } as never,
      onRequestQuotePreview,
      onSubmit,
    });

    fireEvent.click(screen.getByRole("button", { name: "Choose network" }));
    fireEvent.click(
      await screen.findByRole("button", { name: /All channels/ }),
    );
    await revealPlacements();
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: /Actions for/ }),
      ).toHaveLength(2),
    );
    await waitFor(() =>
      expect(onRequestQuotePreview).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ currency: "USD" })]),
        expect.any(AbortSignal),
      ),
    );
    expect(onRequestQuotePreview).toHaveBeenCalledTimes(1);
    expect(onRequestQuotePreview.mock.calls[0][0]).toHaveLength(2);
    const soldTotal = screen
      .getAllByText("Sale total")[0]
      ?.parentElement?.querySelector("input");
    expect(soldTotal).toBeTruthy();
    fireEvent.change(soldTotal!, { target: { value: "735" } });
    fireEvent.click(screen.getByRole("button", { name: "Create shared post" }));
    const [title] = await screen.findAllByDisplayValue("Advertising post");
    fireEvent.change(title, { target: { value: "Campaign creative" } });
    fireEvent.change(screen.getByPlaceholderText(/Write your Telegram post/), {
      target: { value: "Campaign text" },
    });

    fireEvent.click(screen.getAllByRole("button", { name: /Actions for/ })[0]);
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit channel post" }),
    );
    expect(
      screen.queryByRole("button", { name: /Select a published post/ }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Create sale" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const payload = onSubmit.mock.calls[0][0];
    expect(payload.priceAllocation).toEqual({
      mode: "PROPORTIONAL_BY_AUDIENCE",
      totalAmount: 735,
    });
    expect(
      payload.placements.map(
        (placement: { agreedPrice: number }) => placement.agreedPrice,
      ),
    ).toEqual([147, 588]);
    expect(
      payload.placements.every(
        (placement: { managedPostDraft?: { title: string } }) =>
          placement.managedPostDraft?.title === "Campaign creative",
      ),
    ).toBe(true);
    expect(payload.paymentAmount).toBe(735);
    expect(payload.paymentCurrency).toBe("USD");
  });
});


it("reopens a dismissed sale with entered data after a background failure", async () => {
  localStorage.clear();
  localStorage.setItem("selected-workspace-id", "workspace-a");
  let reject!: (error: Error) => void;
  const onSubmit = vi.fn((_payload: Parameters<ComponentProps<typeof AdSaleModal>["onSubmit"]>[0], _workspaceId?: string) => new Promise<never>((_, fail) => { reject = fail; }));
  const modal = renderModal({ onSubmit, workspaceTimezone: "UTC" }, true);
  fireEvent.click(await screen.findByRole("button", { name: "External channels" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Client contact" }), { target: { value: "client@example.com" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Channel owner" }), { target: { value: "@publisher" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Amount received" }), { target: { value: "180" } });
  await waitFor(() => expect(screen.getByRole("button", { name: "Create sale" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  modal.updateProps({ busy: true });
  fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  localStorage.setItem("selected-workspace-id", "workspace-b");
  reject(new Error("Checkout failed"));
  expect((await screen.findAllByText("Checkout failed")).some((element) => element.offsetParent !== null || element.className.includes("mt-4"))).toBe(true);
  expect(screen.getByRole("textbox", { name: "Client contact" })).toHaveValue("client@example.com");
  expect(screen.getByRole("button", { name: "Close dialog" })).toBeEnabled();
  expect(onSubmit.mock.calls[0][1]).toBe("workspace-a");
});

it("retains the saved draft identity through a dismissed failure and deletes it in its original workspace", async () => {
  localStorage.clear();
  localStorage.setItem("selected-workspace-id", "workspace-a");
  let reject!: (error: Error) => void;
  let finish!: (value: { sale: object }) => void;
  const onSubmit = vi.fn().mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; })).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const onDeleteSavedDraft = vi.fn().mockResolvedValue(undefined);
  const onSaveDraft = vi.fn().mockResolvedValue("draft-1");
  renderModal({ onSubmit, onDeleteSavedDraft, workspaceTimezone: "UTC", onSaveDraft }, true);
  fireEvent.click(await screen.findByRole("button", { name: "External channels" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Client contact" }), { target: { value: "client@example.com" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Channel owner" }), { target: { value: "@publisher" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Amount received" }), { target: { value: "180" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(onSaveDraft).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.getByRole("button", { name: "Create sale" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
  reject(new Error("Checkout failed"));
  await screen.findAllByText("Checkout failed");
  localStorage.setItem("selected-workspace-id", "workspace-b");
  act(() => window.dispatchEvent(new Event("telegram-system:workspace-changed")));
  expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Retry sale creation" })).toBeDisabled();
  localStorage.setItem("selected-workspace-id", "workspace-a");
  act(() => window.dispatchEvent(new Event("telegram-system:workspace-changed")));
  await waitFor(() => expect(screen.getByRole("button", { name: "Retry sale creation" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Retry sale creation" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
  localStorage.setItem("selected-workspace-id", "workspace-b");
  finish({ sale: {} });
  await waitFor(() => expect(onDeleteSavedDraft).toHaveBeenCalledExactlyOnceWith("draft-1", "workspace-a"));
});
