import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { CrossPromotionPlan } from "@telegram-system/shared";
import { renderWithI18n } from "@/test/render-with-i18n";
import { telegramAdSalesApi } from "@/lib/api";
import { CrossPromotionPlanModal } from "./cross-promotion-plan-modal";

vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => false }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("./cross-promotion-plan-view", () => ({
  CrossPromotionPlanView: (props: Parameters<typeof import("./cross-promotion-plan-view").CrossPromotionPlanView>[0]) => {
    props.resolvedTargets.current.set(props.state.targets[0]?.clientId ?? "target:0", { promo: { id: "p1", text: "Text of p1 {{invite_link}}" }, inviteLink: { url: "https://t.me/+one" } } as never);
    props.resolvedTargets.current.set(props.state.targets[1]?.clientId ?? "target:1", { promo: { id: "p2", text: "Text of p2 {{invite_link}}" }, inviteLink: { url: "https://t.me/+two" } } as never);
    return <><button type="button" onClick={props.onSubmit}>Submit</button><span>{props.state.error}</span></>;
  },
}));

it("keeps each promo and link attached to its own row for the same channel", async () => {
  vi.spyOn(telegramAdSalesApi, "listProductsByChannels").mockResolvedValue({});
  const post = { title: "", text: "Partner post", imageUrls: [], buttonRows: [] };
  const targets = [{ telegramChannelId: "own", promoId: "p1", inviteLinkId: "l1" }, { telegramChannelId: "own", promoId: "p2", inviteLinkId: "l2" }];
  const draft = { title: "VP", publisherIds: ["own"], partnerIds: [], post, date: "2031-01-11", time: "12:00", targets, outboundMode: "PROMO", publisherSettings: { formatIds: {}, times: {} } };
  const initial = { id: "draft", kind: "DIRECT_MUTUAL", status: "DRAFT", title: "VP", scheduledAt: "2031-01-11T12:00:00Z", publisherChannelIds: ["own"], targets, publicationPost: { ...post, formDraft: draft }, placementPostIds: [] } as unknown as CrossPromotionPlan;
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CrossPromotionPlanModal open kind="DIRECT_MUTUAL" initial={initial} mode="edit" channels={[{ id: "own", title: "Own" } as never]} networks={[]} loading={false} saving={false}
      onClose={vi.fn()} onSaveDraft={vi.fn()} onSubmit={onSubmit} />
  </QueryClientProvider>);
  await waitFor(() => { fireEvent.click(screen.getByRole("button", { name: "Submit" })); expect(onSubmit).toHaveBeenCalled(); });
  expect(onSubmit.mock.calls[0][0].publicationPost.partnerPublications).toMatchObject([
    { target: { promoId: "p1" }, post: { text: "Text of p1 https://t.me/+one" } },
    { target: { promoId: "p2" }, post: { text: "Text of p2 https://t.me/+two" } },
  ]);
});

it("sends the old request shape for a unique channel with a local row key", async () => {
  vi.spyOn(telegramAdSalesApi, "listProductsByChannels").mockResolvedValue({});
  const post = { title: "", text: "Partner post", imageUrls: [], buttonRows: [] };
  const legacyTarget = { telegramChannelId: "own", promoId: "p1", inviteLinkId: "l1" };
  const draft = { title: "VP", publisherIds: ["own"], partnerIds: [], post, date: "2031-01-11", time: "12:00", targets: [{ ...legacyTarget, clientId: "local-row" }], outboundMode: "PROMO", publisherSettings: { formatIds: {}, times: {} } };
  const initial = { id: "draft", kind: "DIRECT_MUTUAL", status: "DRAFT", title: "VP", scheduledAt: "2031-01-11T12:00:00Z", publisherChannelIds: ["own"], targets: [legacyTarget], publicationPost: { ...post, formDraft: draft }, placementPostIds: [] } as unknown as CrossPromotionPlan;
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CrossPromotionPlanModal open kind="DIRECT_MUTUAL" initial={initial} mode="edit" channels={[{ id: "own", title: "Own" } as never]} networks={[]} loading={false} saving={false}
      onClose={vi.fn()} onSaveDraft={vi.fn()} onSubmit={onSubmit} />
  </QueryClientProvider>);
  await waitFor(() => { fireEvent.click(screen.getByRole("button", { name: "Submit" })); expect(onSubmit).toHaveBeenCalled(); });
  const body = onSubmit.mock.calls[0][0];
  expect(body.targets).toEqual([legacyTarget]);
  expect(body.publicationPost.partnerPublications).toMatchObject([{ id: "partner-1", target: legacyTarget }]);
  expect(body.publicationPost.partnerPublications[0].target).not.toHaveProperty("clientId");
});
