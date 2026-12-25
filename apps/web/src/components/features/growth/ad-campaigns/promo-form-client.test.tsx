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
  IconPicker: () => <button type="button">Add emoji</button>,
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

describe("client of a client promo", () => {
  it("finds a saved client by search and saves the promo for that client", async () => {
    window.localStorage.clear();
    mocks.searchAdvertisers.mockResolvedValue([
      { id: "client-1", displayName: "Дима", telegramUsername: "@dima_ads" },
    ]);
    const onSubmit = form({ defaultIsClient: true });
    await userEvent.click(screen.getByRole("button", { name: "No client" }));
    await userEvent.type(screen.getByPlaceholderText("Search clients"), "Ди");
    await userEvent.click(await screen.findByRole("button", { name: /Дима/ }));
    expect(mocks.searchAdvertisers).toHaveBeenCalledWith({ q: "Ди", limit: 20 });
    await userEvent.type(screen.getByPlaceholderText("Promo title"), "Для Димы");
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
    expect(screen.getByRole("button", { name: "No channel" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "No client" }),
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
    ).toEqual({ telegramChannelId: null, advertiserId: null });
    expect(
      promoPayloadOwner({ isClient: false, channelId: "channel-1", client: dima }),
    ).toEqual({ telegramChannelId: "channel-1", advertiserId: null });
  });

  it("keeps the chosen client in an unfinished draft", () => {
    const draft = { ...emptyPromoModalDraft(true), client: dima };
    expect(isMeaningfulPromoModalDraft(draft)).toBe(true);
    expect(normalizePromoModalDraft(draft)?.client).toEqual(dima);
    expect(
      normalizePromoModalDraft({ ...draft, client: undefined })?.client,
    ).toBeNull();
  });
});
