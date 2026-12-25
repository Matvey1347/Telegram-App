import { expect, it } from "vitest";
import type { CrossPromotionTargetInput } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { emptyCrossPromotionPost } from "../../cross-promotion-plan-draft";
import type { Exits } from "./exits";
import type { PromotionForm } from "./promotion-form";
import { promotionReview } from "./promotion-review";
import type { TargetSource } from "./target-source";
import type { Copy } from "./wizard-parts";

const copy: Copy = { locale: "en", say: (_, english) => english, count: (value, _, [one, many]) => `${value} ${value === 1 ? one : many}` };
const channels = ["a", "b", "x", "y"].map((id) => ({ id, title: `Channel ${id}` }) as TelegramChannel);
const products = { a: [{ id: "a24", name: "1/24" }], b: [{ id: "b48", name: "1/48" }] };
const link = (id: string) => ({ promos: [], link: { id: `l-${id}`, name: `Link ${id}`, url: `https://t.me/+${id}` }, loading: false, failed: false }) as unknown as TargetSource;
const post = { ...emptyCrossPromotionPost(), text: "Text" };

const review = (direct: boolean, exits: Partial<Exits>, targets: CrossPromotionTargetInput[] = []) => promotionReview({
  copy, channels, networks: [], products, sources: { a: link("a"), b: link("b") }, modeOf: () => "write",
  form: { direct, contact: "@partner", targets, usesOwnPost: false, ownPost: post,
    exits: { publisherIds: [], date: "2030-01-10", time: "18:00", post, publisherSettings: { formatIds: {}, times: {} }, additionalPublisherPosts: [], ...exits } } as unknown as PromotionForm,
});

it("lists every placement next to its channel, repeated and different ones included", () => {
  const { when, post: posts } = review(true, {
    publisherIds: ["a", "b"],
    publisherSettings: { formatIds: { a: "a24", b: "b48" }, dates: { a: "2030-01-10", b: "2030-01-11" }, times: { a: "18:00", b: "20:00" } },
    additionalPublisherPosts: [{ id: "second", post, settings: { formatIds: { a: "a24", b: "b48" }, dates: { a: "2030-01-10", b: "2030-01-12" }, times: { a: "18:00", b: "09:00" } } }],
  });
  expect(when[0].rows).toEqual([
    ["Channel a", "Thu 10 Jan 18:00 · 1/24\nThu 10 Jan 18:00 · 1/24"],
    ["Channel b", "Fri 11 Jan 20:00 · 1/48\nSat 12 Jan 09:00 · 1/48"],
  ]);
  expect(posts[0].rows).toEqual([["Publication 1", "differs per channel\nText"], ["Publication 2", "differs per channel\nText"]]);
});

it("shows the links that are sent, not the shared one they replace", () => {
  const own = (id: string) => ({ id, url: `https://t.me/+own-${id}` });
  const linkRow = (publisherIds: string[], count = 1) => review(false, { publisherIds }, ["a", "b", "a"].slice(0, count).map((id) =>
    ({ telegramChannelId: id, promoId: null, inviteLinkId: `l-${id}`, publisherInviteLinks: { x: own("x"), gone: own("gone") } }))).creative[0].rows.at(-1);
  expect(linkRow(["x"])).toEqual(["Link", "Channel x: https://t.me/+own-x"]);
  expect(linkRow(["x", "y"])).toEqual(["Link", "Link a\nhttps://t.me/+a\nChannel x: https://t.me/+own-x"]);
  expect(linkRow(["x"], 3)?.[1]).toContain("Channel x: https://t.me/+own-x");
  // Three or more channels are listed compactly, the shared address included.
  expect(linkRow(["x", "y"], 3)?.[1]).toContain("Link a\nhttps://t.me/+a");
});
