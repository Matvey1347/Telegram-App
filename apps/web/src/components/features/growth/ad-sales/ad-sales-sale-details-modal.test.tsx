import { render as baseRender, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps, ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@/providers/toast-provider";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SaleDetailsModal } from "./ad-sales-sale-details-modal";

// The delete-payment window reports its result through the app alert host.
function render(ui: ReactElement) {
  const client = new QueryClient();
  const wrap = (element: ReactElement) => <QueryClientProvider client={client}><ToastProvider>{element}</ToastProvider></QueryClientProvider>;
  const view = baseRender(wrap(ui));
  return { ...view, rerender: (next: ReactElement) => view.rerender(wrap(next)) };
}
// The API's real allocation validator (Prisma Decimal arithmetic), for the form → JSON → server contract.
// The API's real allocation validator and Decimal (Prisma, 20 significant digits, half up).
import { decimal, keptByServer, validatePaymentAllocations } from "./payment-server.test-support";

const auth = vi.hoisted(() => ({ access: { isOwner: true, permissionKeys: [] as string[] } }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: auth.access } }) }));

vi.mock("@/components/icons/icon-avatar", () => ({
  IconAvatar: ({ label, icon }: { label?: string; icon?: { value?: string } }) => <span aria-label={label}>{icon?.value}</span>,
}));

vi.mock("@/components/features/workspace/member-select", () => ({
  MemberSelect: () => <div>Member selector</div>,
}));

vi.mock("./placement-post/placement-post-composer", () => ({
  PlacementPostComposer: ({
    draft,
    onChange,
  }: {
    draft: { title: string };
    onChange: (next: {
      draft: { title: string };
      telegramPostId: null;
    }) => void;
  }) => (
    <label>
      Title
      <input
        aria-label="Title"
        value={draft.title}
        onChange={(event) =>
          onChange({
            draft: { ...draft, title: event.target.value },
            telegramPostId: null,
          })
        }
      />
    </label>
  ),
}));

vi.mock("@/components/features/telegram/telegram/telegram-post-draft-editor", () => ({
  TelegramPostDraftEditor: ({ draft, titleField, onChange }: { draft: { title: string }; titleField: string; onChange: (draft: { title: string }) => void }) =>
    titleField === "visible" ? <label>Title<input aria-label="Title" value={draft.title} onChange={event => onChange({ ...draft, title: event.target.value })} /></label> : <div>Post preview</div>,
}));
vi.mock("@/components/features/telegram/post-choice/send-post-button", () => ({ SendPostButton: () => <button>Send to bot</button> }));

vi.mock("./ad-sale-placement-bot-actions", () => ({
  AdSalePlacementBotActions: ({
    onImported,
  }: {
    onImported: (draft: {
      title: string;
      text: string;
      imageUrls: string[];
      buttonRows: [];
    }) => void;
  }) => (
    <button
      type="button"
      onClick={() =>
        onImported({
          title: "Bot post",
          text: "Captured content",
          imageUrls: [],
          buttonRows: [],
        })
      }
    >
      Send from bot
    </button>
  ),
}));

describe("SaleDetailsModal", () => {
  // The date picker labels today's cell "<day> (Today)" and the placement card
  // shows lifecycle relative to now, so these tests depend on the wall clock
  // (the fixtures live in August 2026). Pin "now"; only Date is faked.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T12:00:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows a deal-shaped skeleton while the requested deal is loading", () => {
    render(
      <SaleDetailsModal
        open
        loading
        sale={null}
        onClose={vi.fn()}
        accounts={[]}
        channels={[]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        onSave={vi.fn()}
        onAction={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Loading deal")).toBeTruthy();
    expect(screen.queryByText("Psychology")).toBeNull();
  });

  it("opens a lightweight deal overview before editing one placement", async () => {
    const user = userEvent.setup();
    render(
      <SaleDetailsModal
        open
        onClose={vi.fn()}
        sale={sale}
        accounts={[]}
        channels={[
          {
            id: "channel-1",
            title: "Psychology",
            photoUrl: "https://example.com/psychology.jpg",
          } as never,
        ]}
        productsByChannelId={{
          "channel-1": [{ id: "format-1", name: "1/24" } as never],
        }}
        settings={undefined}
        rates={undefined}
        onSave={vi.fn()}
        onAction={vi.fn()}
      />,
    );

    expect(
      screen.getByText("Choose the placement you want to edit."),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Campaign tracking" })).toHaveAttribute(
      "href",
      `/ad-sales/campaigns/${saleId}`,
    );
    expect(
      screen.getByText("Format 2/48"),
    ).toBeTruthy();
    expect(screen.getByText("Scheduled 25/08/2026, 18:00")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Edit transaction" }),
    ).toBeTruthy();
    expect(screen.getByText("102грн linked")).toBeTruthy();
    expect(screen.queryByLabelText("Price (грн)")).toBeNull();
    expect(
      screen.getByRole("link", { name: /Open in system/ }),
    ).toHaveAttribute("href", "/telegram-posts/channel-1/editor?postId=post-1");
    expect(
      screen.getByRole("link", { name: /Open in Telegram/ }),
    ).toHaveAttribute("href", "https://t.me/example/42");
    expect(screen.queryByText(/Published in Telegram/)).toBeNull();
    expect(screen.getAllByLabelText("Views: 1234")).toHaveLength(2);
    expect(screen.getAllByLabelText("Reactions: 56")).toHaveLength(2);
    expect(screen.getAllByLabelText("Forwards: 7")).toHaveLength(2);
    expect(screen.getAllByLabelText("Comments: 8")).toHaveLength(2);

    await user.click(
      screen.getByRole("button", { name: "Edit placement Psychology" }),
    );

    expect(screen.getByText("Edit placement")).toBeTruthy();
    expect(screen.queryByText("RESERVED")).toBeNull();
    expect(screen.getByRole("img", { name: "Psychology" })).toBeTruthy();
    expect(screen.queryByText(/Recommended .* · minimum /)).toBeNull();
    expect(screen.getByText("Managed post linked")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change post" })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /Open in system/ }),
    ).toHaveAttribute("href", "/telegram-posts/channel-1/editor?postId=post-1");
    expect(
      screen.getByRole("link", { name: /Open in Telegram/ }),
    ).toHaveAttribute("href", "https://t.me/example/42");
  });

  it("gives every placement its own edit button that opens that placement", async () => {
    const user = userEvent.setup();
    const source = sale as unknown as { placements: Array<Record<string, unknown>> };
    const twoPlacements = {
      ...source,
      placements: [
        source.placements[0],
        { ...source.placements[0], id: "placement-2", telegramChannelId: "channel-2" },
      ],
    } as never;
    render(
      <SaleDetailsModal
        open
        onClose={vi.fn()}
        sale={twoPlacements}
        accounts={[]}
        channels={[
          { id: "channel-1", title: "Psychology" } as never,
          { id: "channel-2", title: "Sleep" } as never,
        ]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        onSave={vi.fn()}
        onAction={vi.fn()}
      />,
    );

    const first = screen.getByRole("button", { name: "Edit placement Psychology" });
    const second = screen.getByRole("button", { name: "Edit placement Sleep" });
    expect((first as HTMLButtonElement).disabled).toBe(false);
    expect((second as HTMLButtonElement).disabled).toBe(false);

    await user.click(second);
    expect(screen.getByText("Edit placement")).toBeTruthy();
    expect(screen.getAllByText("Sleep").length).toBeGreaterThan(0);
    expect(screen.queryByText("Psychology")).toBeNull();
  });

  it("keeps placement publication actions out of the editor", async () => {
    const user = userEvent.setup();
    const scheduledSale = JSON.parse(JSON.stringify(sale)) as {
      status: string;
      placements: Array<{ status: string }>;
    };
    scheduledSale.status = "SCHEDULED";
    scheduledSale.placements.forEach((placement) => {
      placement.status = "SCHEDULED";
    });

    render(
      <SaleDetailsModal
        open
        onClose={vi.fn()}
        sale={scheduledSale as never}
        accounts={[]}
        channels={[{ id: "channel-1", title: "Psychology" } as never]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        onSave={vi.fn()}
        onAction={vi.fn()}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Edit placement Psychology" }),
    );

    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reschedule" })).toBeNull();
  });

  it("skips unchanged placements when saving from the placement editor", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const sourceSale = sale as unknown as Record<string, unknown> & {
      placements: Array<Record<string, unknown>>;
    };
    const saleWithTwoPlacements = {
      ...sourceSale,
      placements: [
        sourceSale.placements[0],
        {
          ...sourceSale.placements[0],
          id: "placement-2",
          telegramChannelId: "channel-2",
        },
      ],
    } as never;

    render(
      <SaleDetailsModal
        open
        onClose={vi.fn()}
        sale={saleWithTwoPlacements}
        accounts={[]}
        channels={[
          { id: "channel-1", title: "Psychology" } as never,
          { id: "channel-2", title: "Psychology 2" } as never,
        ]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        onSave={onSave}
        onAction={vi.fn()}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Edit placement Psychology" }),
    );
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        saleWithTwoPlacements,
        expect.objectContaining({
          placements: [],
        }), expect.anything()
      ),
    );
  });

  it("saves the selected publication date after finance accounts refresh", async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    const onSave = vi.fn().mockRejectedValueOnce(new Error("Server rejected changes"))
      .mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const props = {
      open: true,
      onClose: vi.fn(),
      sale,
      channels: [{ id: "channel-1", title: "Psychology" }] as never[],
      productsByChannelId: {},
      settings: undefined,
      rates: undefined,
      onSave,
      onAction: vi.fn(),
    };
    const { rerender } = render(<SaleDetailsModal {...props} accounts={[]} />);
    await user.click(screen.getByRole("button", { name: "Edit placement Psychology" }));
    await user.click(screen.getByRole("button", { name: "Select Publication date" }));
    await user.click(screen.getAllByRole("button", { name: /^26$/ })[0]);

    rerender(<SaleDetailsModal {...props} accounts={[{ id: "finance-account" } as never]} />);
    const save = screen.getByRole("button", { name: "Save changes" });
    await user.click(save);
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Server rejected changes")).toBeInTheDocument();
    expect(document.querySelector("[data-modal-loader]")).toBeNull();
    await user.click(save);
    expect(save).toHaveAttribute("aria-busy", "true");
    expect(save).toBeDisabled();
    expect(document.querySelector("[data-modal-loader]")).not.toBeNull();
    expect(screen.queryByText(/Processing|Saving deal changes/i)).toBeNull();
    finish();
    // The shared job layer announces the end of the save.
    await waitFor(() => expect(props.onClose).toHaveBeenCalledOnce());
    expect(onSave).toHaveBeenCalledWith(
      sale,
      expect.objectContaining({
        placements: [
          expect.objectContaining({ scheduledAt: "2026-08-26T16:00:00.000Z" }),
        ],
      }),
      expect.anything(),
    );
  });

  it("applies a changed common time to every placement in the deal", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const sourceSale = sale as unknown as Record<string, unknown> & {
      placements: Array<Record<string, unknown>>;
    };
    const saleWithTwoPlacements = {
      ...sourceSale,
      placements: [
        sourceSale.placements[0],
        {
          ...sourceSale.placements[0],
          id: "placement-2",
          telegramChannelId: "channel-2",
          scheduledAt: "2026-08-25T17:00:00.000Z",
        },
      ],
    } as never;

    render(
      <SaleDetailsModal
        open
        onClose={vi.fn()}
        sale={saleWithTwoPlacements}
        accounts={[]}
        channels={[
          { id: "channel-1", title: "Psychology" } as never,
          { id: "channel-2", title: "Psychology 2" } as never,
        ]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        onSave={onSave}
        onAction={vi.fn()}
      />,
    );

    await user.clear(screen.getByLabelText("Time for all"));
    await user.type(screen.getByLabelText("Time for all"), "19:30");
    expect(screen.queryByRole("button", { name: /Apply all/ })).toBeNull();

    expect(onSave).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const savedPlacements = onSave.mock.calls[0][1].placements;
    expect(savedPlacements).toHaveLength(2);
    expect(
      savedPlacements.map(
        (placement: { scheduledAt: string }) => placement.scheduledAt,
      ),
    ).toEqual(["2026-08-25T17:30:00.000Z", "2026-08-25T17:30:00.000Z"]);
  });

  it("saves payment edits with the deal footer and hides transaction notes", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);

    render(
      <SaleDetailsModal
        open
        onClose={vi.fn()}
        sale={sale}
        accounts={[]}
        channels={[]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        onSave={onSave}
        onAction={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    const amount = screen.getByRole("textbox", { name: "Amount (грн)" });
    await user.clear(amount);
    await user.type(amount, "125");
    expect(screen.queryByLabelText("Notes")).toBeNull();
    expect(screen.queryByRole("button", { name: "Update transaction" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        sale,
        expect.objectContaining({
          placements: [],
          payments: [expect.objectContaining({ id: "payment-1", amount: 125 })],
        }), expect.anything()
      ),
    );
  });

  it("preserves a stale payment draft but never submits it with a refreshed version", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const source = sale as unknown as import("@telegram-system/shared").TelegramAdSale;
    const initial = { ...source, payments: source.payments!.map((payment) => ({ ...payment, updatedAt: "2026-08-24T05:00:00.000Z" })) };
    const refreshed = { ...initial, payments: initial.payments.map((payment) => ({ ...payment, amount: "140", updatedAt: "2026-08-24T06:00:00.000Z" })) };
    const props = { open: true, onClose: vi.fn(), accounts: [], channels: [], productsByChannelId: {}, settings: undefined, rates: undefined, onSave, onAction: vi.fn() };
    const { rerender } = render(<SaleDetailsModal {...props} sale={initial} />);
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    const amount = screen.getByRole("textbox", { name: "Amount (грн)" });
    await user.clear(amount);
    await user.type(amount, "125");
    rerender(<SaleDetailsModal {...props} sale={refreshed} />);
    expect(screen.getByText(/This deal was updated elsewhere/)).toBeVisible();
    expect(amount).toHaveValue("125");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(onSave).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /Reload latest deal/ }));
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    const reloadedAmount = screen.getByRole("textbox", { name: "Amount (грн)" });
    expect(reloadedAmount).toHaveValue("140");
    await user.clear(reloadedAmount);
    await user.type(reloadedAmount, "135");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(refreshed, expect.objectContaining({
      payments: [expect.objectContaining({ amount: 135, expectedUpdatedAt: "2026-08-24T06:00:00.000Z" })],
    }), expect.anything()));
  });

  it("saves changed placement date and payment amount without changing actual paidAt", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <SaleDetailsModal
        open
        onClose={onClose}
        sale={sale}
        accounts={[]}
        channels={[]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        onSave={onSave}
        onAction={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    const amount = screen.getByRole("textbox", { name: "Amount (грн)" });
    await user.clear(amount);
    await user.type(amount, "135");
    await user.click(screen.getByRole("button", { name: "Select Date for all" }));
    await user.click(screen.getAllByRole("button", { name: "27" }).at(-1)!);
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        sale,
        expect.objectContaining({
          placements: [expect.objectContaining({ scheduledAt: "2026-08-27T16:00:00.000Z" })],
          payments: [expect.objectContaining({ id: "payment-1", amount: 135, paidAt: "2026-08-24T04:52:00.000Z", allocations: [] })],
        }), expect.anything()
      ),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("reschedules a placement without submitting a payment write", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <SaleDetailsModal open onClose={vi.fn()} sale={sale} accounts={[]} channels={[]} productsByChannelId={{}} settings={undefined} rates={undefined} onSave={onSave} onAction={vi.fn()} />,
    );
    await user.click(screen.getByRole("button", { name: "Select Date for all" }));
    await user.click(screen.getAllByRole("button", { name: "27" }).at(-1)!);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(sale, expect.objectContaining({
      placements: [expect.objectContaining({ scheduledAt: "2026-08-27T16:00:00.000Z" })],
      payments: [],
    }), expect.anything()));
  });

  it("requires explicit allocation changes and preserves paidAt on an allocation-only save", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <SaleDetailsModal open onClose={vi.fn()} sale={sale} accounts={[]} channels={[{ id: "channel-1", title: "Psychology" } as never]} productsByChannelId={{}} settings={undefined} rates={undefined} onSave={onSave} onAction={vi.fn()} />,
    );
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    await user.click(screen.getByText(/Revenue allocations/));
    await user.type(screen.getByLabelText(/Allocation for Psychology/), "45");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(sale, expect.objectContaining({
      placements: [],
      payments: [expect.objectContaining({ amount: 102, paidAt: "2026-08-24T04:52:00.000Z", allocations: [{ placementId: "placement-1", amount: 45 }] })],
    }), expect.anything()));
  });

  it("places publication deletion beside the deal save action", () => {
    const onAction = vi.fn();
    render(
      <SaleDetailsModal
        open
        onClose={vi.fn()}
        sale={sale}
        accounts={[]}
        channels={[]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        onSave={vi.fn()}
        onAction={onAction}
      />,
    );

    const deleteButton = screen.getByRole("button", {
      name: "Delete publications",
    });
    expect(deleteButton).toHaveClass("w-full");
    expect(deleteButton.parentElement).toContainElement(
      screen.getByRole("button", { name: "Save changes" }),
    );
  });

  it("confirms removal of a linked finance transaction so it can be registered later", async () => {
    const user = userEvent.setup();
    const onDeletePayment = vi.fn().mockResolvedValue(undefined);
    render(
      <SaleDetailsModal
        open
        onClose={vi.fn()}
        sale={sale}
        accounts={[]}
        channels={[]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        onSave={vi.fn()}
        onAction={vi.fn()}
        onDeletePayment={onDeletePayment}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    await user.click(
      screen.getByRole("button", { name: "Delete transaction" }),
    );
    expect(screen.queryByPlaceholderText("finance transaction")).toBeNull();
    await user.click(screen.getByLabelText("Also clear the deal value"));
    await user.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(onDeletePayment).toHaveBeenCalledWith(sale, "payment-1", {
        clearDealAmount: true,
        expectedUpdatedAt: "2026-08-24T05:00:00.000Z",
      }),
    );
    expect(screen.getByText("No finance transaction linked")).toBeTruthy();
  });

  it("keeps the delete window open with its option, no loader and an error message when deleting the linked transaction fails", async () => {
    const user = userEvent.setup();
    const onDeletePayment = vi.fn().mockRejectedValue(new Error("Server said no"));
    render(
      <SaleDetailsModal
        open
        onClose={vi.fn()}
        sale={sale}
        accounts={[]}
        channels={[]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        onSave={vi.fn()}
        onAction={vi.fn()}
        onDeletePayment={onDeletePayment}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    await user.click(screen.getByRole("button", { name: "Delete transaction" }));
    expect(screen.queryByPlaceholderText("finance transaction")).toBeNull();
    await user.click(screen.getByLabelText("Also clear the deal value"));
    await user.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(onDeletePayment).toHaveBeenCalled());
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).toBeNull());
    expect(await screen.findByText("Server said no")).toBeTruthy();
    expect(screen.getByLabelText("Also clear the deal value")).toBeChecked();
    expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled();
  });

  it("creates a transaction inside the deal with automatic allocation and an idempotent retry", async () => {
    const user = userEvent.setup();
    const onCreatePayment = vi.fn().mockRejectedValueOnce(new Error("Response lost — retry")).mockResolvedValue(undefined);
    const sourceSale = sale as unknown as Record<string, unknown>;
    const cashReceivedAfter = Math.floor(Date.now() / 60_000) * 60_000;
    const unpaidSale = {
      ...sourceSale,
      totalPaidAmount: "0",
      outstandingAmount: "102",
      payments: [],
    } as never;

    render(
      <SaleDetailsModal
        open
        onClose={vi.fn()}
        sale={unpaidSale}
        accounts={[
          {
            id: "account-1",
            name: "Main account",
            currency: "UAH",
            isActive: true,
            iconPresentation: { type: "unicode", value: "💳" },
          } as never,
          { id: "foreign-account", name: "Foreign account", currency: "USD", isActive: true } as never,
        ]}
        channels={[{ id: "channel-1", title: "Psychology" } as never]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        onSave={vi.fn()}
        onAction={vi.fn()}
        onCreatePayment={onCreatePayment}
      />,
    );

    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await user.click(
      screen.getByRole("button", { name: "Create finance transaction" }),
    );

    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByText("Main account (грн)")).toBeTruthy();
    expect(screen.getByText("💳")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Main account/ }));
    expect(screen.queryByRole("button", { name: /Foreign account/ })).not.toBeInTheDocument();
    const matchingOptions = screen.getAllByRole("button", { name: /Main account/ });
    expect(matchingOptions).toHaveLength(2);
    await user.click(matchingOptions[1]);
    expect(
      screen.getByText(/split automatically across the unpaid channel/),
    ).toBeTruthy();
    expect(document.querySelector('input[type="datetime-local"]')).toBeNull();
    expect(screen.queryByText("Allocations")).toBeNull();
    expect(screen.getByText("Paid date")).toBeVisible();
    expect(screen.getByText("Paid time")).toBeVisible();

    const amountInput = screen.getByLabelText("Amount (грн)");
    await user.clear(amountInput);
    await user.type(amountInput, "310");
    expect(
      screen.getByText(/208грн will be recorded as an unallocated/),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Create transaction" }),
    ).toBeEnabled();

    await user.click(
      screen.getByRole("button", { name: "Create transaction" }),
    );

    await waitFor(() =>
      expect(onCreatePayment).toHaveBeenCalledWith(
        unpaidSale,
        expect.objectContaining({
          accountId: "account-1",
          amount: 310,
          currency: "UAH",
          paidAt: expect.any(String),
          allocations: [{ placementId: "placement-1", amount: 102 }],
        }),
      ),
    );
    await screen.findByText("Response lost — retry");
    await user.click(screen.getByRole("button", { name: "Create transaction" }));
    await waitFor(() => expect(onCreatePayment).toHaveBeenCalledTimes(2));
    expect(onCreatePayment.mock.calls[1][1]).toEqual(onCreatePayment.mock.calls[0][1]);
    expect(onCreatePayment.mock.calls[0][1].idempotencyKey).toEqual(expect.any(String));
    const recordedPaidAt = Date.parse(onCreatePayment.mock.calls[0][1].paidAt);
    expect(recordedPaidAt).toBeGreaterThanOrEqual(cashReceivedAfter);
    expect(recordedPaidAt).toBeLessThanOrEqual(Date.now());
    expect(recordedPaidAt).not.toBe(Date.parse("2026-08-25T16:00:00.000Z"));
  });

  it("splits a paid legacy free deal across its zero-priced placements", () => {
    const source = sale as unknown as {
      placements: Array<Record<string, unknown>>;
      payments: Array<Record<string, unknown>>;
    };
    const freeSale = {
      ...source,
      settlementCurrency: "USD",
      totalAgreedAmount: "0",
      totalPaidAmount: "650",
      placements: [
        {
          ...source.placements[0],
          id: "placement-1",
          agreedPrice: "0",
          currency: "USD",
        },
        {
          ...source.placements[0],
          id: "placement-2",
          agreedPrice: "0",
          currency: "USD",
        },
      ],
      payments: [
        {
          ...source.payments[0],
          amount: "650",
          currency: "UAH",
          allocations: [],
        },
      ],
    } as never;

    render(
      <SaleDetailsModal
        open
        onClose={vi.fn()}
        sale={freeSale}
        accounts={[]}
        channels={[{ id: "channel-1", title: "Psychology" } as never]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        onSave={vi.fn()}
        onAction={vi.fn()}
      />,
    );

    expect(screen.getAllByText("325грн")).toHaveLength(2);
  });

  it("saves an edited buyer with the rest of the deal", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    const saleWithClient = {
      ...(sale as unknown as Record<string, unknown>),
      advertiserId: "advertiser-1",
    } as never;
    render(
      <SaleDetailsModal
        open
        onClose={onClose}
        sale={saleWithClient}
        accounts={[]}
        channels={[{ id: "channel-1", title: "Psychology" } as never]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        onSave={onSave}
        onAction={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "New client" }));
    const buyer = screen.getByRole("textbox", { name: "Telegram username" });
    await user.clear(buyer);
    await user.type(buyer, "@new_buyer");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(onClose).toHaveBeenCalledTimes(1);

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        saleWithClient,
        expect.objectContaining({ buyerContact: "@new_buyer" }), expect.anything()
      ),
    );
  });

  it("edits one shared post and saves it for every linked placement", async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    const onUpdateSharedPost = vi.fn().mockRejectedValueOnce(new Error("Server rejected changes"))
      .mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const onClose = vi.fn();
    const source = sale as unknown as Record<string, unknown> & {
      placements: Array<Record<string, unknown>>;
    };
    const sharedSale = {
      ...source,
      placements: [
        source.placements[0],
        {
          ...source.placements[0],
          id: "placement-2",
          telegramChannelId: "channel-2",
          managedPostId: "post-2",
          managedPost: {
            ...(source.placements[0].managedPost as Record<string, unknown>),
            id: "post-2",
          },
        },
      ],
    } as never;

    render(
      <SaleDetailsModal
        open
        onClose={onClose}
        sale={sharedSale}
        accounts={[]}
        channels={[
          { id: "channel-1", title: "Psychology" } as never,
          { id: "channel-2", title: "Business" } as never,
        ]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        onSave={vi.fn()}
        onAction={vi.fn()}
        onUpdateSharedPost={onUpdateSharedPost}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Edit shared post" }));
    expect(screen.getByText("Edit shared post")).toBeTruthy();
    expect(screen.queryByLabelText("Title")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    const title = screen.getByLabelText("Title");
    await user.clear(title);
    await user.type(title, "Updated campaign");
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByLabelText("Title")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Title")).toHaveValue("Updated campaign");
    const save = screen.getByRole("button", { name: "Update in all channels" });
    await user.click(save);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Server rejected changes")).toBeInTheDocument();
    expect(document.querySelector("[data-modal-loader]")).toBeNull();
    await user.click(save);
    expect(save).toHaveAttribute("aria-busy", "true");
    expect(save).toBeDisabled();
    expect(document.querySelector("[data-modal-loader]")).not.toBeNull();
    expect(screen.queryByText(/Processing|Saving deal changes/i)).toBeNull();
    finish();
    expect(await screen.findByText("Shared post updated.")).toBeInTheDocument();
    expect(onClose).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(onUpdateSharedPost).toHaveBeenCalledWith(
        sharedSale,
        expect.objectContaining({ title: "Updated campaign" }),
      ),
    );
  });

  it("offers select, paste, and create options for a placement post", async () => {
    const user = userEvent.setup();
    const onLoadPlacementPosts = vi.fn().mockResolvedValue([
      {
        id: "telegram-post-42",
        title: "Campaign post",
        publishedAt: "2026-08-25T10:00:00.000Z",
      },
    ]);
    const onSave = vi.fn().mockResolvedValue(undefined);
    const sourceSale = sale as unknown as Record<string, unknown> & {
      placements: Array<Record<string, unknown>>;
    };
    const saleWithoutPost = {
      ...sourceSale,
      placements: sourceSale.placements.map((placement) => ({
        ...placement,
        managedPostId: null,
        telegramPostId: null,
      })),
    } as never;
    render(
      <SaleDetailsModal
        open
        onClose={vi.fn()}
        sale={saleWithoutPost}
        accounts={[]}
        channels={[{ id: "channel-1", title: "Psychology" } as never]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        onSave={onSave}
        onAction={vi.fn()}
        onLoadPlacementPosts={onLoadPlacementPosts}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Edit placement Psychology" }));
    const postOptions = within(
      screen.getByLabelText("Advertising post options"),
    );
    expect(postOptions.getAllByRole("tab")).toHaveLength(3);
    expect(postOptions.getByRole("tab", { name: "Select post" })).toBeTruthy();
    expect(postOptions.getByRole("tab", { name: "Paste link" })).toBeTruthy();
    expect(
      postOptions.getByRole("tab", { name: "Create new post" }),
    ).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Select post" })).toBeTruthy();
    expect(screen.queryByText("Restore last bot import")).toBeNull();
    await user.click(postOptions.getByRole("tab", { name: "Select post" }));

    expect(
      postOptions.getByRole("tab", { name: "Select post" }),
    ).toHaveAttribute("aria-selected", "true");
    await user.click(postOptions.getByRole("tab", { name: "Paste link" }));
    await user.type(
      screen.getByPlaceholderText("https://t.me/channel/123"),
      "https://t.me/channel/42",
    );
    expect(screen.queryByText("Paste the Telegram post link")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          placements: expect.arrayContaining([
            expect.objectContaining({
              postAttachment: { telegramPostUrl: "https://t.me/channel/42" },
            }),
          ]),
        }),
        expect.anything(),
      );
    });
    expect(onLoadPlacementPosts).toHaveBeenCalledTimes(1);
  });

  it("saves the publication imported through the System Bot with placement changes", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const saleWithoutPost = {
      ...(sale as unknown as Record<string, unknown>),
      placements: (
        sale as unknown as { placements: Array<Record<string, unknown>> }
      ).placements.map((placement) => ({
        ...placement,
        managedPost: null,
        managedPostId: null,
        telegramPostId: null,
      })),
    } as never;
    render(
      <SaleDetailsModal
        open
        onClose={vi.fn()}
        sale={saleWithoutPost}
        accounts={[]}
        channels={[{ id: "channel-1", title: "Psychology" } as never]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        onSave={onSave}
        onAction={vi.fn()}
        systemBotConnected
        systemBotWorkspaceId="workspace-1"
        systemBotUsername="test_bot"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Edit placement Psychology" }));
    await user.click(
      within(screen.getByLabelText("Advertising post options")).getByRole(
        "tab",
        { name: "Create new post" },
      ),
    );
    expect(screen.getByRole("button", { name: "Write by hand" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Send from bot" }));
    // The imported draft is the selected create flow; a stale/empty published
    // post selector must not block saving it.
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          placements: [
            expect.objectContaining({
              id: "placement-1",
              managedPostDraft: expect.objectContaining({
                title: "Bot post",
                text: "Captured content",
              }),
            }),
          ],
        }),
        expect.anything(),
      );
    });
  });

  it("shows the scheduled post window and remaining lifecycle in the placement card", () => {
    const sourceSale = sale as unknown as Record<string, unknown> & {
      placements: Array<Record<string, unknown>>;
    };
    const saleWithLifecycle = {
      ...sourceSale,
      placements: sourceSale.placements.map((placement) => ({
        ...placement,
        telegramPostId: "telegram-post-42",
        publishedAt: "2026-08-25T14:00:00.000Z",
        plannedDeleteAt: "2026-08-26T17:00:00.000Z",
      })),
    } as never;

    render(
      <SaleDetailsModal
        open
        onClose={vi.fn()}
        sale={saleWithLifecycle}
        accounts={[]}
        channels={[{ id: "channel-1", title: "Psychology" } as never]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        onSave={vi.fn()}
        onAction={vi.fn()}
      />,
    );

    expect(screen.getByText(/25\/08\/2026.*→.*26\/08\/2026/)).toBeTruthy();
    expect(screen.getByText("Automatic deletion pending")).toBeTruthy();
  });

  it("keeps only the system link after a post was automatically deleted", () => {
    const sourceSale = sale as unknown as Record<string, unknown> & {
      placements: Array<Record<string, unknown>>;
    };
    const deletedSale = {
      ...sourceSale,
      placements: sourceSale.placements.map((placement) => ({
        ...placement,
        publishedAt: "2026-08-25T14:00:00.000Z",
        plannedDeleteAt: "2026-08-26T14:00:00.000Z",
        deletedAt: "2026-08-26T14:00:05.000Z",
      })),
    } as never;

    render(
      <SaleDetailsModal
        open
        onClose={vi.fn()}
        sale={deletedSale}
        accounts={[]}
        channels={[{ id: "channel-1", title: "Psychology" } as never]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        onSave={vi.fn()}
        onAction={vi.fn()}
      />,
    );

    const deletion = screen.getByText("Automatically deleted");
    expect(deletion).toHaveClass("text-neutral-500");
    const details = screen.getByText("Format 2/48").parentElement;
    expect(details).toContainElement(deletion);
    expect(details).toHaveTextContent(/25\/08\/2026.*→.*26\/08\/2026/);
    expect(screen.queryByText("Original campaign text")).not.toBeInTheDocument();
    expect(screen.queryByText(/Auto-delete after/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open in system/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Open in Telegram/ })).toBeNull();
  });

  it("saves a changed amount for a three-channel deal with the allocation following the amount", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const base = sale as unknown as import("@telegram-system/shared").TelegramAdSale;
    const channelIds = ["channel-1", "channel-2", "channel-3"];
    const threeChannelSale = {
      ...base,
      totalAgreedAmount: "300",
      placements: channelIds.map((telegramChannelId, index) => ({ ...base.placements[0], id: `placement-${index + 1}`, telegramChannelId, agreedPrice: "100" })),
      payments: [{
        ...base.payments![0],
        amount: "300",
        allocations: channelIds.map((_, index) => ({ id: `allocation-${index + 1}`, telegramAdSalePlacementId: `placement-${index + 1}`, amount: "100", currency: "UAH" })),
      }],
    } as never;
    render(
      <SaleDetailsModal open onClose={vi.fn()} sale={threeChannelSale} accounts={[]}
        channels={channelIds.map((id, index) => ({ id, title: `Channel ${index + 1}` }) as never)}
        productsByChannelId={{}} settings={undefined} rates={undefined} onSave={onSave} onAction={vi.fn()} />,
    );
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    const amount = screen.getByRole("textbox", { name: "Amount (грн)" });
    await user.clear(amount);
    await user.type(amount, "240");
    // The proposed split is visible before saving, without opening the allocation panel.
    expect(screen.getByRole("status")).toHaveTextContent(/Allocation changes to save: Channel 3 .*100.*→.*40/);
    await user.click(screen.getByText(/Revenue allocations/));
    expect(screen.getByLabelText(/Allocation for Channel 3/)).toHaveValue("40");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(threeChannelSale, expect.objectContaining({
      payments: [expect.objectContaining({
        amount: 240,
        allocations: [
          { placementId: "placement-1", amount: 100 },
          { placementId: "placement-2", amount: 100 },
          { placementId: "placement-3", amount: 40 },
        ],
      })],
    }), expect.anything()));
    expect(screen.queryByText(/cannot exceed the received payment/)).toBeNull();
  });

  it("never saves a blank or malformed amount over a recorded payment", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const base = sale as unknown as import("@telegram-system/shared").TelegramAdSale;
    const allocated = {
      ...base,
      payments: [{ ...base.payments![0], allocations: [{ id: "allocation-1", telegramAdSalePlacementId: "placement-1", amount: "102", currency: "UAH" }] }],
    } as never;
    // Unallocated and fully allocated payments alike.
    for (const [fixture, input] of [[sale, ""], [allocated, ""], [allocated, "80,50"]] as const) {
      const { unmount } = render(<SaleDetailsModal open onClose={vi.fn()} sale={fixture} accounts={[]} channels={[]} productsByChannelId={{}} settings={undefined} rates={undefined} onSave={onSave} onAction={vi.fn()} />);
      await user.click(screen.getByRole("button", { name: "Edit transaction" }));
      const amount = screen.getByRole("textbox", { name: "Amount (грн)" });
      await user.clear(amount);
      if (input) await user.type(amount, input);
      await user.click(screen.getByRole("button", { name: "Save changes" }));
      expect(await screen.findByText(/Enter a payment amount greater than zero/)).toBeVisible();
      unmount();
    }
    expect(onSave).not.toHaveBeenCalled();
  });

  it("re-splits several followed payments one by one so they never share a placement's capacity", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const base = sale as unknown as import("@telegram-system/shared").TelegramAdSale;
    const payment = (id: string, amount: string) => ({
      ...base.payments![0], id, amount, allocations: [{ id: `allocation-${id}`, telegramAdSalePlacementId: "placement-1", amount, currency: "UAH" }],
    });
    const twoPayments = {
      ...base,
      placements: [
        { ...base.placements[0], agreedPrice: "100" },
        { ...base.placements[0], id: "placement-2", telegramChannelId: "channel-2", agreedPrice: "15" },
      ],
      payments: [payment("payment-1", "50"), payment("payment-2", "20")],
    } as never;
    render(
      <SaleDetailsModal open onClose={vi.fn()} sale={twoPayments} accounts={[]}
        channels={[{ id: "channel-1", title: "Psychology" }, { id: "channel-2", title: "Travel" }] as never}
        productsByChannelId={{}} settings={undefined} rates={undefined} onSave={onSave} onAction={vi.fn()} />,
    );
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    const amounts = screen.getAllByRole("textbox", { name: "Amount (грн)" });
    await user.clear(amounts[0]);
    await user.type(amounts[0], "60");
    await user.clear(amounts[1]);
    await user.type(amounts[1], "30");
    await user.click(screen.getByRole("button", { name: "Edit placement Psychology" }));
    const price = within(screen.getByText("Price (грн)").closest("div")!).getByRole("textbox");
    await user.clear(price);
    await user.type(price, "70");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const saved = onSave.mock.calls[0][1].payments as Array<{ allocations: Array<{ placementId: string; amount: number }> }>;
    const byPlacement = (id: string) => saved.flatMap((p) => p.allocations).filter((a) => a.placementId === id).reduce((sum, a) => sum + a.amount, 0);
    expect(byPlacement("placement-1")).toBeLessThanOrEqual(70);
    expect(byPlacement("placement-2")).toBeLessThanOrEqual(15);
  });

  it("re-splits a followed amount when a placement price is lowered afterwards", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const base = sale as unknown as import("@telegram-system/shared").TelegramAdSale;
    const twoChannels = {
      ...base,
      placements: [
        { ...base.placements[0], agreedPrice: "100" },
        { ...base.placements[0], id: "placement-2", telegramChannelId: "channel-2", agreedPrice: "100" },
      ],
      payments: [{ ...base.payments![0], amount: "50", allocations: [{ id: "allocation-1", telegramAdSalePlacementId: "placement-1", amount: "50", currency: "UAH" }] }],
    } as never;
    render(
      <SaleDetailsModal open onClose={vi.fn()} sale={twoChannels} accounts={[]}
        channels={[{ id: "channel-1", title: "Psychology" }, { id: "channel-2", title: "Travel" }] as never}
        productsByChannelId={{}} settings={undefined} rates={undefined} onSave={onSave} onAction={vi.fn()} />,
    );
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    const amount = screen.getByRole("textbox", { name: "Amount (грн)" });
    await user.clear(amount);
    await user.type(amount, "80");
    await user.click(screen.getByRole("button", { name: "Edit placement Psychology" }));
    const price = within(screen.getByText("Price (грн)").closest("div")!).getByRole("textbox");
    await user.clear(price);
    await user.type(price, "70");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(twoChannels, expect.objectContaining({
      placements: [expect.objectContaining({ id: "placement-1", agreedPrice: 70 })],
      payments: [expect.objectContaining({ amount: 80, allocations: [{ placementId: "placement-1", amount: 70 }, { placementId: "placement-2", amount: 10 }] })],
    }), expect.anything()));
  });

  it("blocks a manual allocation that would only fit after another payment saves, instead of saving part of the deal", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const base = sale as unknown as import("@telegram-system/shared").TelegramAdSale;
    const twoPayments = {
      ...base,
      placements: [
        { ...base.placements[0], agreedPrice: "100" },
        { ...base.placements[0], id: "placement-2", telegramChannelId: "channel-2", agreedPrice: "100" },
      ],
      payments: [
        { ...base.payments![0], id: "payment-1", amount: "50", allocations: [{ id: "a-1", telegramAdSalePlacementId: "placement-1", amount: "50", currency: "UAH" }] },
        { ...base.payments![0], id: "payment-2", amount: "40", allocations: [{ id: "a-2", telegramAdSalePlacementId: "placement-2", amount: "40", currency: "UAH" }] },
      ],
    } as never;
    render(
      <SaleDetailsModal open onClose={vi.fn()} sale={twoPayments} accounts={[]}
        channels={[{ id: "channel-1", title: "Psychology" }, { id: "channel-2", title: "Travel" }] as never}
        productsByChannelId={{}} settings={undefined} rates={undefined} onSave={onSave} onAction={vi.fn()} />,
    );
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    const amounts = screen.getAllByRole("textbox", { name: "Amount (грн)" });
    await user.clear(amounts[0]);
    await user.type(amounts[0], "90");
    for (const summary of screen.getAllByText(/Revenue allocations/)) await user.click(summary);
    const second = screen.getAllByLabelText(/Allocation for /).slice(2);
    await user.clear(second[1]);
    await user.type(second[0], "40");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/Payments together exceed the agreed price of Psychology/)).toBeVisible();
    expect(onSave).not.toHaveBeenCalled();
  });

  const twoChannelSale = (prices: [string, string], payments: Array<{ id: string; amount: string; allocations: Array<[string, string]> }>) => {
    const base = sale as unknown as import("@telegram-system/shared").TelegramAdSale;
    return {
      ...base,
      placements: [
        { ...base.placements[0], agreedPrice: prices[0] },
        { ...base.placements[0], id: "placement-2", telegramChannelId: "channel-2", agreedPrice: prices[1] },
      ],
      payments: payments.map(({ id, amount, allocations }) => ({
        ...base.payments![0], id, amount,
        allocations: allocations.map(([placementId, value], index) => ({ id: `${id}-${index}`, telegramAdSalePlacementId: placementId, amount: value, currency: "UAH" })),
      })),
    } as never;
  };
  const renderTwoChannels = (fixture: never, onSave: ReturnType<typeof vi.fn>) => render(
    <SaleDetailsModal open onClose={vi.fn()} sale={fixture} accounts={[]}
      channels={[{ id: "channel-1", title: "Psychology" }, { id: "channel-2", title: "Travel" }] as never}
      productsByChannelId={{}} settings={undefined} rates={undefined} onSave={onSave as ComponentProps<typeof SaleDetailsModal>["onSave"]} onAction={vi.fn()} />,
  );
  const setPrice = async (user: ReturnType<typeof userEvent.setup>, channel: string, value: string) => {
    await user.click(screen.getByRole("button", { name: `Edit placement ${channel}` }));
    const price = within(screen.getByText("Price (грн)").closest("div")!).getByRole("textbox");
    await user.clear(price);
    await user.type(price, value);
  };

  it("never rewrites an unchanged payment's historical shares when another channel's price is edited", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const historical = twoChannelSale(["100", "100"], [{ id: "payment-1", amount: "50", allocations: [["placement-1", "70"]] }]);
    renderTwoChannels(historical, onSave);
    await setPrice(user, "Travel", "80");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const saved = onSave.mock.calls[0][1] as { placements: Array<{ id: string; agreedPrice: number }>; payments: unknown[] };
    expect(saved.placements).toEqual([expect.objectContaining({ id: "placement-2", agreedPrice: 80 })]);
    expect(saved.payments).toEqual([]);
  });

  it("does not block a time edit on a paid legacy deal with zero prices", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    // The read model reports financeSkipped=false for paid deals even when the stored flag is true.
    const legacy = twoChannelSale(["0", "0"], [{ id: "payment-1", amount: "10", allocations: [["placement-1", "10"]] }]);
    renderTwoChannels(legacy, onSave);
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    const time = within(screen.getByText("Paid time").closest("div")!).getByRole("textbox");
    await user.clear(time);
    await user.type(time, "07:15");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(legacy, expect.objectContaining({
      payments: [expect.objectContaining({ allocations: [{ placementId: "placement-1", amount: 10 }] })],
    }), expect.anything()));
    expect(screen.queryByText(/exceed the agreed price/)).toBeNull();
  });

  it("allocates a raised amount against a price raised in the same edit, in either input order", async () => {
    for (const priceFirst of [true, false]) {
      const user = userEvent.setup();
      const onSave = vi.fn().mockResolvedValue(undefined);
      const fixture = twoChannelSale(["100", "100"], [{ id: "payment-1", amount: "200", allocations: [["placement-1", "100"], ["placement-2", "100"]] }]);
      const { unmount } = renderTwoChannels(fixture, onSave);
      const raiseAmount = async () => {
        await user.click(screen.getByRole("button", { name: "Edit transaction" }));
        const amount = screen.getByRole("textbox", { name: "Amount (грн)" });
        await user.clear(amount);
        await user.type(amount, "250");
      };
      if (priceFirst) {
        await setPrice(user, "Psychology", "150");
        await user.click(screen.getByRole("button", { name: "Back to deal" }));
      }
      await raiseAmount();
      if (!priceFirst) await setPrice(user, "Psychology", "150");
      await user.click(screen.getByRole("button", { name: "Save changes" }));
      await waitFor(() => expect(onSave).toHaveBeenCalledWith(fixture, expect.objectContaining({
        placements: [expect.objectContaining({ id: "placement-1", agreedPrice: 150 })],
        payments: [expect.objectContaining({ amount: 250, allocations: [{ placementId: "placement-1", amount: 150 }, { placementId: "placement-2", amount: 100 }] })],
      }), expect.anything()));
      unmount();
    }
  });

  type Deal = import("@telegram-system/shared").TelegramAdSale;
  type SavedPayment = { amount: number; allocations: Array<{ placementId: string; amount: number }> };
  const uahDeal = (prices: string[], amount: string, shares: string[]) => {
    const base = sale as unknown as Deal;
    return {
      ...base,
      placements: prices.map((agreedPrice, index) => ({ ...base.placements[0], id: `placement-${index + 1}`, telegramChannelId: `channel-${index + 1}`, agreedPrice })),
      payments: [{ ...base.payments![0], amount, allocations: shares.map((share, index) => ({ id: `a-${index}`, telegramAdSalePlacementId: `placement-${index + 1}`, amount: share, currency: "UAH" })) }],
    } as never as Deal;
  };
  const renderUah = (deal: Deal, onSave: ReturnType<typeof vi.fn>) => render(
    <SaleDetailsModal open onClose={vi.fn()} sale={deal as never} accounts={[]}
      channels={deal.placements.map((placement, index) => ({ id: placement.telegramChannelId, title: `Channel ${index + 1}` })) as never}
      productsByChannelId={{}} settings={undefined} rates={undefined} onSave={onSave as ComponentProps<typeof SaleDetailsModal>["onSave"]} onAction={vi.fn()} />,
  );
  /** The saved payload after JSON, checked by the API's real validator (Prisma Decimal) with the saved prices applied first. */
  const serverAccepts = (deal: Deal, onSave: ReturnType<typeof vi.fn>) => {
    const saved = JSON.parse(JSON.stringify(onSave.mock.calls[0][1])) as { placements: Array<{ id: string; agreedPrice: number }>; payments: SavedPayment[] };
    const payment = saved.payments[0];
    const placements = deal.placements.map((placement) => ({
      id: placement.id, telegramChannelId: placement.telegramChannelId, status: placement.status, publishedAt: null,
      agreedPrice: decimal(saved.placements.find((item) => item.id === placement.id)?.agreedPrice ?? placement.agreedPrice), currency: "UAH",
      paymentAllocations: deal.payments!.flatMap((stored) => (stored.allocations ?? [])
        .filter((allocation) => allocation.telegramAdSalePlacementId === placement.id)
        .map((allocation) => ({ telegramAdSalePaymentId: stored.id, amount: decimal(allocation.amount), currency: "UAH", payment: { status: "ACTIVE" } }))),
    }));
    const kept = keptByServer(deal.payments!.find((stored) => stored.id === "payment-1"), payment.amount, payment.allocations);
    validatePaymentAllocations(kept.amount, kept.allocations, placements, false, "UAH", "payment-1");
    return payment;
  };
  const typeAmount = async (user: ReturnType<typeof userEvent.setup>, value: string) => {
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    const input = screen.getByRole("textbox", { name: "Amount (грн)" });
    await user.clear(input);
    await user.type(input, value);
  };

  it("sends shares the server's Decimal validator accepts after JSON serialization", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const deal = uahDeal(["0.01", "200000", "1"], "100.5", ["0.01", "99.99", "0.5"]);
    renderUah(deal, onSave);
    await typeAmount(user, "100000.12350427649");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const payment = serverAccepts(deal, onSave);
    expect(payment.amount).toBe(100000.12350427649);
    // The changed share is cut to what a JSON number carries; the 9e-11 left over stays unallocated.
    expect(payment.allocations).toEqual([
      { placementId: "placement-1", amount: 0.01 },
      { placementId: "placement-2", amount: 99999.6135042764 },
      { placementId: "placement-3", amount: 0.5 },
    ]);
  });

  it("shows an unallocated remainder of any size instead of rounding it to 0.00", async () => {
    const user = userEvent.setup();
    renderUah(uahDeal(["200000"], "100000.12350427649", ["100000.12350427"]), vi.fn());
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    await user.click(screen.getByText(/Revenue allocations/));
    expect(screen.getByText("Unallocated cash: 0.00000000649грн.")).toBeVisible();
  });

  it("keeps stored float noise and still passes the server when the amount and a price change together", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const deal = uahDeal(["99", "1", "1", "1"], "99.03", ["99", "0.010000000000000005", "0.010000000000000005", "0.00999999999999999"]);
    renderUah(deal, onSave);
    await setPrice(user, "Channel 1", "100");
    await user.click(screen.getByRole("button", { name: "Back to deal" }));
    await typeAmount(user, "100.03");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const payment = serverAccepts(deal, onSave);
    // Stored shares are sent as they are; the changed share takes the whole change, as the server sums exactly.
    expect(payment.allocations).toEqual([
      { placementId: "placement-1", amount: 100 },
      { placementId: "placement-2", amount: 0.010000000000000005 },
      { placementId: "placement-3", amount: 0.010000000000000005 },
      { placementId: "placement-4", amount: 0.00999999999999999 },
    ]);
  });

  it("blocks a share finer than the money column stores (DECIMAL(65,30)) before saving", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderUah(uahDeal(["100", "1"], "100", ["99", "0"]), onSave);
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    await user.click(screen.getByText(/Revenue allocations/));
    const share = screen.getByLabelText(/Allocation for Channel 2/);
    await user.clear(share);
    await user.type(share, "0.0000000000000000000000000000005");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Amounts can have at most 30 digits after the decimal point.")).toBeVisible();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("never blocks a time edit on historical shares with noise digits", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    // Stored exactly; the amount and shares are resent as JSON numbers (100 and 1e-18), which the server reads as the stored Decimals.
    const deal = uahDeal(["100", "1"], "100.000000000000000001", ["100", "0.000000000000000001"]);
    renderUah(deal, onSave);
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    const time = within(screen.getByText("Paid time").closest("div")!).getByRole("textbox");
    await user.clear(time);
    await user.type(time, "07:15");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(serverAccepts(deal, onSave).allocations).toEqual([
      { placementId: "placement-1", amount: 100 },
      { placementId: "placement-2", amount: 1e-18 },
    ]);
  });

  it("has no free switch in the deal form, only in the finance transaction editor", async () => {
    const user = userEvent.setup();
    render(<SaleDetailsModal open onClose={vi.fn()} sale={sale} accounts={[]} channels={[]} productsByChannelId={{}} settings={undefined} rates={undefined} onSave={vi.fn()} onAction={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Free placement" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Free" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    expect(screen.getByRole("button", { name: "Free" })).toBeVisible();
  });

  it("saves a zero payment and zero prices when the free switch of the finance transaction is on", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<SaleDetailsModal open onClose={vi.fn()} sale={sale} accounts={[]} channels={[]} productsByChannelId={{}} settings={undefined} rates={undefined} onSave={onSave} onAction={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    await user.click(screen.getByRole("button", { name: "Free" }));
    expect(screen.getByText(/Payments will be set to 0/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(sale, expect.objectContaining({
      placements: expect.arrayContaining([expect.objectContaining({ agreedPrice: 0 })]),
      payments: [expect.objectContaining({ amount: 0, allocations: [] })],
      freeDeal: true,
    }), expect.anything()));
    expect(screen.queryByText(/greater than zero/)).toBeNull();
  });

  it("drops the free choice when the transaction editor is closed, so Save does not zero prices", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<SaleDetailsModal open onClose={vi.fn()} sale={sale} accounts={[]} channels={[]} productsByChannelId={{}} settings={undefined} rates={undefined} onSave={onSave} onAction={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    await user.click(screen.getByRole("button", { name: "Free" }));
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    expect(screen.getByRole("button", { name: "Free" })).toHaveAttribute("aria-pressed", "false");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    if (onSave.mock.calls.length) expect(onSave.mock.calls[0][1]).not.toHaveProperty("freeDeal");
  });

  it("offers the free switch for a deal without a payment and saves zero prices with no payment", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const unpaid = { ...(sale as object), payments: [] } as unknown as typeof sale;
    render(<SaleDetailsModal open onClose={vi.fn()} sale={unpaid} accounts={[]} channels={[]} productsByChannelId={{}} settings={undefined} rates={undefined} onSave={onSave} onAction={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Create finance transaction" }));
    await user.click(screen.getByRole("button", { name: "Free" }));
    expect(screen.getByText(/no payment needed/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(unpaid, expect.objectContaining({
      placements: expect.arrayContaining([expect.objectContaining({ agreedPrice: 0 })]),
      payments: [],
      freeDeal: true,
    }), expect.anything()));
    expect(screen.queryByText(/greater than zero/)).toBeNull();
  });

  it("still rejects zeroing a recorded payment when the free switch is off", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<SaleDetailsModal open onClose={vi.fn()} sale={sale} accounts={[]} channels={[]} productsByChannelId={{}} settings={undefined} rates={undefined} onSave={onSave} onAction={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    const amount = screen.getByRole("textbox", { name: "Amount (грн)" });
    await user.clear(amount);
    await user.type(amount, "0");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/Enter a payment amount greater than zero/)).toBeVisible();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("keeps a historical zero-amount payment editable", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const base = sale as unknown as import("@telegram-system/shared").TelegramAdSale;
    const zero = { ...base, payments: [{ ...base.payments![0], amount: "0", allocations: [] }] } as never;
    render(<SaleDetailsModal open onClose={vi.fn()} sale={zero} accounts={[]} channels={[]} productsByChannelId={{}} settings={undefined} rates={undefined} onSave={onSave} onAction={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    const time = within(screen.getByText("Paid time").closest("div")!).getByRole("textbox");
    await user.clear(time);
    await user.type(time, "07:15");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(zero, expect.objectContaining({
      payments: [expect.objectContaining({ amount: 0, allocations: [] })],
    }), expect.anything()));
  });

  it("changes the whole deal to another currency only after an explicit confirmation", async () => {
    const user = userEvent.setup();
    const onChangeCurrency = vi.fn().mockRejectedValueOnce(new Error("This deal has 2 payments.")).mockResolvedValue(undefined);
    const onSave = vi.fn();
    const onClose = vi.fn();
    const accounts = [
      { id: "account-1", name: "Main account", currency: "UAH", isActive: true },
      { id: "usd-account", name: "Dollar account", currency: "USD", isActive: true },
    ] as never;
    render(<SaleDetailsModal open onClose={onClose} sale={sale} accounts={accounts} channels={[]} productsByChannelId={{}} settings={undefined} rates={undefined} onSave={onSave} onAction={vi.fn()} onChangeCurrency={onChangeCurrency} />);
    const pickDollarAccount = async () => {
      await user.click(screen.getByRole("button", { name: /Main account/ }));
      await user.click(screen.getByRole("button", { name: /Dollar account \(USD\)/ }));
    };

    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    await pickDollarAccount();
    expect(screen.getByText("Change the deal currency from грн to USD? Amounts stay the same; there is no conversion.")).toBeTruthy();
    expect(onChangeCurrency).not.toHaveBeenCalled();

    // Declining keeps the payment on its account, in the deal currency.
    await user.click(screen.getByRole("button", { name: "Keep грн" }));
    expect(screen.queryByText(/Change the deal currency/)).toBeNull();
    expect(screen.getByRole("textbox", { name: "Amount (грн)" })).toBeTruthy();

    // A refusal from the server is shown and the deal stays open.
    await pickDollarAccount();
    await user.click(screen.getByRole("button", { name: "Change currency to USD" }));
    expect(await screen.findByText("This deal has 2 payments.")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Change currency to USD" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onChangeCurrency).toHaveBeenLastCalledWith(sale, { currency: "USD", accountId: "usd-account" });
    expect(onSave).not.toHaveBeenCalled();
  });
});

const saleId = "sale-1";
const sale = {
  id: saleId,
  advertiserName: "@astrakarmaved",
  advertiserTelegram: "@astrakarmaved",
  advertiserTelegramSnapshot: "@astrakarmaved",
  title: null,
  origin: "DIRECT",
  assignedMemberId: "member-1",
  status: "RESERVED",
  settlementCurrency: "UAH",
  totalAgreedAmount: "102",
  totalPaidAmount: "102",
  placements: [
    {
      id: "placement-1",
      telegramChannelId: "channel-1",
      telegramAdProductId: "format-1",
      topDurationMinutesSnapshot: 120,
      feedDurationHoursSnapshot: 48,
      deleteAfterHoursSnapshot: 48,
      isPermanentSnapshot: false,
      scheduledAt: "2026-08-25T16:00:00.000Z",
      timezone: "Europe/Warsaw",
      agreedPrice: "102",
      recommendedPrice: "170.7",
      minimumPrice: "100",
      currency: "UAH",
      status: "RESERVED",
      manualPriceReason: null,
      managedPostId: "post-1",
      managedPost: {
        id: "post-1",
        title: "Campaign",
        text: "Original campaign text",
        imageUrls: [],
        buttonRows: [],
        status: "PUBLISHED",
        telegramRemoteStatus: "PUBLISHED",
        telegramMessageIds: ["42"],
        telegramMessageUrls: ["https://t.me/example/42"],
        publishedAt: "2026-08-25T16:00:00.000Z",
        scheduledAt: null,
        lastError: null,
      },
      telegramPost: {
        id: "telegram-post-42",
        viewsCount: 1234,
        reactionsCount: 56,
        forwardsCount: 7,
        commentsCount: 8,
        postDate: "2026-08-25T16:00:00.000Z",
      },
    },
  ],
  payments: [
    {
      id: "payment-1",
      accountId: "account-1",
      amount: "102",
      currency: "UAH",
      paidAt: "2026-08-24T04:52:00.000Z",
      updatedAt: "2026-08-24T05:00:00.000Z",
      notes: null,
      status: "ACTIVE",
    },
  ],
} as never;
