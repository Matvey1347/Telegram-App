import type { PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CrossPromotionPlan, CrossPromotionPlanKind } from "@telegram-system/shared";
import {
  emptyCrossPromotionPost,
  type CrossPromotionModalDraft,
} from "./cross-promotion-plan-draft";
import { useCrossPromotionDraftState } from "./use-cross-promotion-draft-state";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    authApi: {
      ...actual.authApi,
      me: vi.fn().mockResolvedValue({
        workspace: { timezone: "Europe/Warsaw" },
      }),
    },
  };
});

const savedPlan = { get publicationPost() { return { formDraft: storedDraft("DIRECT_MUTUAL") }; } } as unknown as CrossPromotionPlan;

function storedDraft(kind: CrossPromotionPlanKind): CrossPromotionModalDraft {
  return {
    iconId: null,
    title: `${kind} restored`,
    publisherMode: "channels",
    publisherNetworkId: "",
    publisherIds: kind === "DIRECT_MUTUAL" ? ["publisher-1"] : [],
    partnerIds: [],
    partnerAdvertiserId: null,
    partnerContact: "",
    partnerTelegram: "",
    targets:
      kind === "OWN_CHANNELS"
        ? [
            {
              telegramChannelId: "target-1",
              promoId: "promo-1",
              inviteLinkId: "invite-1",
            },
          ]
        : [],
    post: { ...emptyCrossPromotionPost(), text: "Inbound post" },
    date: "2026-09-20",
    partnerDate: "2026-09-21",
    time: "10:00",
    publisherSettings: { formatIds: {}, times: {} },
    partnerSettings: { formatIds: {}, times: {} },
    outboundMode: "CUSTOM",
    outboundPost: {
      ...emptyCrossPromotionPost(),
      text: kind === "DIRECT_MUTUAL" ? "Outbound partner post" : "",
    },
    importedChannels: [],
  };
}

function store(kind: CrossPromotionPlanKind) {
  localStorage.setItem(
    `ads:cross-promotion:${kind}:draft:default`,
    JSON.stringify({
      version: 3,
      drafts: [
        {
          id: `${kind}-draft`,
          createdAt: "2026-09-15T10:00:00.000Z",
          updatedAt: "2026-09-15T11:00:00.000Z",
          schemaVersion: 1,
          form: storedDraft(kind),
        },
      ],
    }),
  );
}

function wrapper({ children }: PropsWithChildren) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {children}
    </QueryClientProvider>
  );
}

describe("useCrossPromotionDraftState", () => {
  beforeEach(() => localStorage.clear());

  it.each([
    [{}, emptyCrossPromotionPost()],
    [{ text: "Saved text", imageUrls: ["https://example.com/image.jpg"] },
      { ...emptyCrossPromotionPost(), text: "Saved text", imageUrls: ["https://example.com/image.jpg"] }],
  ])("restores a server post with defaults and preserves its content", async (publicationPost, expectedPost) => {
    const initial = { publicationPost, partnerChannelIds: ["partner-1"] } as unknown as CrossPromotionPlan;
    const { result } = renderHook(
      () => useCrossPromotionDraftState({ open: true, initial, kind: "DIRECT_MUTUAL" }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.partnerIds).toEqual(["partner-1"]));
    expect(result.current.post).toEqual(expectedPost);
  });

  it.each(["DIRECT_MUTUAL", "OWN_CHANNELS"] as const)(
    "restores a %s draft through the shared session",
    async (kind) => {
      store("DIRECT_MUTUAL");
      store("OWN_CHANNELS");
      const state = renderHook(
        () => useCrossPromotionDraftState({ open: true, initial: null, kind }),
        { wrapper },
      );
      await waitFor(() =>
        expect(state.result.current.drafts.pendingDrafts).toHaveLength(1),
      );

      act(() =>
        state.result.current.drafts.continueDraft(
          state.result.current.drafts.pendingDrafts[0],
        ),
      );
      expect(state.result.current.title).toBe(`${kind} restored`);
      if (kind === "DIRECT_MUTUAL") {
        expect(state.result.current.outboundPost.text).toBe(
          "Outbound partner post",
        );
      } else {
        expect(state.result.current.targets).toEqual([
          expect.objectContaining({ telegramChannelId: "target-1" }),
        ]);
      }
    },
  );
  it("opens the selected draft directly and starts a clean form without deleting it", async () => {
    store("OWN_CHANNELS");
    const { result, rerender } = renderHook(
      ({ initialDraftId }: { initialDraftId: string | null }) =>
        useCrossPromotionDraftState({ open: true, initial: null, kind: "OWN_CHANNELS", initialDraftId }),
      { wrapper, initialProps: { initialDraftId: "OWN_CHANNELS-draft" as string | null } },
    );
    await waitFor(() => expect(result.current.title).toBe("OWN_CHANNELS restored"));
    expect(result.current.drafts.pendingDrafts).toEqual([]);
    rerender({ initialDraftId: null });
    await waitFor(() => expect(result.current.title).toBe(""));
    expect(result.current.drafts.pendingDrafts).toEqual([]);
    expect(localStorage.getItem("ads:cross-promotion:OWN_CHANNELS:draft:default")).toContain("OWN_CHANNELS restored");
  });

  it("starts a new promotion with the channel and local time of the chosen place", async () => {
    const slot = { channelId: "city", at: "2026-12-22T17:30:00.000Z" };
    const { result } = renderHook(
      () => useCrossPromotionDraftState({ open: true, initial: null, kind: "DIRECT_MUTUAL", initialDraftId: null, slot }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.publisherIds).toEqual(["city"]));
    expect(result.current).toMatchObject({ date: "2026-12-22", time: "18:30", timeOpen: false });
  });

  it("leaves the time open only in a form started from nothing", async () => {
    const start = (initial: CrossPromotionPlan | null) => renderHook(
      () => useCrossPromotionDraftState({ open: true, initial, kind: "DIRECT_MUTUAL", initialDraftId: initial ? undefined : null }), { wrapper }).result;
    const fresh = start(null);
    await waitFor(() => expect(fresh.current.timeOpen).toBe(true));
    act(() => fresh.current.closeTime());
    expect(fresh.current.timeOpen).toBe(false);
    // A plan saved from the browser form restores that form, and its time was saved with it.
    const saved = start(savedPlan);
    await waitFor(() => expect(saved.current.title).toBe("DIRECT_MUTUAL restored"));
    expect(saved.current.timeOpen).toBe(false);
  });

  it("starts a new promotion on the chosen day with the channel still to choose", async () => {
    const slot = { channelId: null, day: "2099-12-26" };
    const { result } = renderHook(
      () => useCrossPromotionDraftState({ open: true, initial: null, kind: "DIRECT_MUTUAL", initialDraftId: null, slot }),
      { wrapper },
    );
    await waitFor(() => expect(result.current).toMatchObject({ date: "2099-12-26", partnerDate: "2099-12-26", publisherIds: [] }));
  });
});
