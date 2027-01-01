import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PromoFormModal } from "./promo-form-modal";
import {
  isMeaningfulPromoModalDraft,
  emptyPromoModalDraft,
  normalizePromoModalDraft,
  promoPayloadOwner,
} from "./promo-form-model";

const mocks = vi.hoisted(() => ({ searchAdvertisers: vi.fn() }));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    telegramAdSalesApi: {
      ...actual.telegramAdSalesApi,
      searchAdvertisers: mocks.searchAdvertisers,
    },
    telegramSystemBotApi: {
      connection: vi.fn().mockResolvedValue({ connected: false }),
    },
  };
});
vi.mock("@/components/features/workspace/member-select", () => ({
  MemberSelect: () => <button type="button">Select member</button>,
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({
    startOperation: () => ({ succeed: vi.fn(), fail: vi.fn() }),
  }),
}));
vi.mock("@/components/icons/icon-picker", () => ({
  IconPicker: ({ onPendingChange }: { onPendingChange?: (pending: boolean) => void }) =>
    <button type="button" onClick={() => onPendingChange?.(true)}>Add emoji</button>,
}));

const look = vi.hoisted(() => ({ design: "v2" }));
vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: look.design, theme: "light" } }),
}));

const dima = { id: "client-1", displayName: "Дима", photoUrl: "https://cdn.test/d.jpg" };
const form = (props: Partial<Parameters<typeof PromoFormModal>[0]>) => {
  const onSubmit = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <PromoFormModal
        open
        title="Promo"
        channels={[{ id: "channel-1", title: "Channel" } as never]}
        onClose={vi.fn()}
        onSubmit={onSubmit}
        {...props}
      />
    </QueryClientProvider>,
  );
  return onSubmit;
};

it("does not save a promo while its new emoji is still being saved", async () => {
  window.localStorage.clear();
  form({});
  await userEvent.type(screen.getByRole("textbox", { name: "Internal title" }), "Promo");
  expect(screen.getByRole("button", { name: "Create promo" })).toBeEnabled();
  await userEvent.click(screen.getByRole("button", { name: "Add emoji" }));
  expect(screen.getByRole("button", { name: "Create promo" })).toBeDisabled();
});

describe("client of a client promo", () => {
  it("finds a saved client by search and saves the promo for that client", async () => {
    window.localStorage.clear();
    mocks.searchAdvertisers.mockResolvedValue([
      { id: "client-1", displayName: "Дима", telegramUsername: "@dima_ads" },
    ]);
    const onSubmit = form({ defaultIsClient: true });
    await userEvent.click(screen.getByRole("button", { name: "Client: No client" }));
    await userEvent.type(screen.getByPlaceholderText("Search clients"), "Ди");
    await userEvent.click(await screen.findByRole("button", { name: /Дима/ }));
    expect(mocks.searchAdvertisers).toHaveBeenCalledWith({ q: "Ди", limit: 20 });
    await userEvent.type(screen.getByRole("textbox", { name: "Internal title" }), "Для Димы");
    await userEvent.click(screen.getByRole("button", { name: "Create promo" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        advertiserId: "client-1",
        telegramChannelId: null,
        isClient: true,
      }),
    );
  });

  it("opens a promo with its client chosen and lets the client be removed", async () => {
    const onSubmit = form({
      initial: {
        id: "promo-1",
        title: "Для Димы",
        text: "Text",
        status: "draft",
        isClient: true,
        advertiserId: "client-1",
        advertiser: dima,
        createdByUser: { id: "user-1", name: "Матвей" },
      } as never,
    });
    // The author left the card; the edit window still names them.
    expect(screen.getByText("Created by").textContent).toBe(
      "Created by Матвей",
    );
    await userEvent.click(screen.getByRole("button", { name: /Дима/ }));
    await userEvent.click(screen.getByRole("button", { name: "No client" }));
    await userEvent.click(screen.getByRole("button", { name: "Save promo" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ advertiserId: null, isClient: true }),
    );
  });

  it("asks an own promo for our channel and never for a client", () => {
    window.localStorage.clear();
    form({});
    expect(screen.getByRole("button", { name: "Channel: No channel" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /No client/ }),
    ).not.toBeInTheDocument();
  });

  it("gives a client promo no channel of ours, and an own promo no client", () => {
    expect(
      promoPayloadOwner({ isClient: true, channelId: "channel-1", client: dima }),
    ).toEqual({ telegramChannelId: null, advertiserId: "client-1" });
    // An own promo that becomes a client one drops the channel it had.
    expect(
      promoPayloadOwner({
        isClient: true,
        channelId: "channel-1",
        client: null,
        initial: { isClient: false, telegramChannelId: "channel-1" },
      }),
    ).toStrictEqual({ telegramChannelId: null });
    expect(
      promoPayloadOwner({
        isClient: false,
        channelId: "channel-1",
        client: dima,
        initial: { isClient: true, telegramChannelId: null, advertiserId: "client-1" },
      }),
    ).toStrictEqual({ telegramChannelId: "channel-1", advertiserId: null });
  });

  it("sends an old API no client field when there is no client to send", () => {
    expect(
      promoPayloadOwner({ isClient: false, channelId: "channel-1", client: null }),
    ).toStrictEqual({ telegramChannelId: "channel-1" });
    expect(
      promoPayloadOwner({
        isClient: true,
        channelId: "",
        client: null,
        initial: { isClient: true, telegramChannelId: null },
      }),
    ).toStrictEqual({ telegramChannelId: null });
  });

  it("keeps the channel field for a client promo in the classic design", async () => {
    look.design = "classic";
    window.localStorage.clear();
    const onSubmit = form({ defaultIsClient: true });
    expect(screen.getByRole("button", { name: "Channel: No channel" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /No client/ })).toBeNull();
    await userEvent.type(screen.getByPlaceholderText("Promo title"), "Classic");
    await userEvent.click(screen.getByRole("button", { name: "Create promo" }));
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("advertiserId");
    look.design = "v2";
  });

  it("keeps the chosen client in an unfinished draft", () => {
    const draft = { ...emptyPromoModalDraft(true), client: dima };
    expect(isMeaningfulPromoModalDraft(draft)).toBe(true);
    expect(normalizePromoModalDraft(draft)?.client).toEqual(dima);
    expect(
      normalizePromoModalDraft({ ...draft, client: undefined })?.client,
    ).toBeNull();
  });

  it("leaves no draft of a form that only chose the current member by itself", () => {
    expect(isMeaningfulPromoModalDraft({ ...emptyPromoModalDraft(), assignedMemberId: "member-me" })).toBe(false);
  });
});
