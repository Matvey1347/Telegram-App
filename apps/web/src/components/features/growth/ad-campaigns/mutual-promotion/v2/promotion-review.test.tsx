// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { CrossPromotionTargetInput, TelegramAdProduct } from "@telegram-system/shared";
import type { Promo, TelegramChannel } from "@/lib/api";
import { emptyCrossPromotionPost } from "../../cross-promotion-plan-draft";
import type { Exits } from "./exits";
import type { PromotionForm } from "./promotion-form";
import { missingParts, promotionReview } from "./promotion-review";
import type { TargetSource } from "./target-source";
import type { Copy } from "./wizard-parts";

const copy: Copy = { locale: "en", say: (_, english) => english, count: (value, _, [one, many]) => `${value} ${value === 1 ? one : many}` };
const channels = ["a", "b", "x", "y"].map((id) => ({ id, title: `🌴 Channel ${id}` }) as TelegramChannel);
const products = {
  a: [{ id: "a24", name: "1/24", estimatedViews: 1200 }], b: [{ id: "b48", name: "1/48", estimatedViews: null }],
} as unknown as Record<string, TelegramAdProduct[]>;
const onPreview = vi.fn();
afterEach(cleanup);
const link = (id: string) => ({ promos: [], link: { id: `l-${id}`, name: `Link ${id}`, url: `https://t.me/+${id}` }, loading: false, failed: false }) as unknown as TargetSource;
const post = { ...emptyCrossPromotionPost(), text: "Text" };

const review = (direct: boolean, exits: Partial<Exits>, targets: CrossPromotionTargetInput[] = [], sources: Record<string, TargetSource> = { a: link("a"), b: link("b") }) => promotionReview({
  copy, channels, networks: [], products, sources, onPreview,
  partner: { key: "partner", name: "Partner Name", username: "@partner", advertiserId: null, photoUrl: "https://example.test/partner.jpg", known: true },
  form: { direct, contact: "@partner", targets, usesOwnPost: false, ownPost: post,
    exits: { publisherIds: [], date: "2030-01-10", time: "18:00", post, publisherSettings: { formatIds: {}, times: {} }, additionalPublisherPosts: [], ...exits } } as unknown as PromotionForm,
});

const twice: Partial<Exits> = {
  publisherIds: ["a", "b"],
  publisherSettings: { formatIds: { a: "a24", b: "b48" }, dates: { a: "2030-01-10", b: "2030-01-11" }, times: { a: "18:00", b: "20:00" } },
  additionalPublisherPosts: [{ id: "second", post: { ...post, text: "Second" }, settings: { formatIds: { a: "a24", b: "a24" }, dates: {}, times: { a: "09:00", b: "09:00" } } }],
};

it("treats an explicit later exit as ready only when another post is ready", () => {
  const later = { id: "second", post: emptyCrossPromotionPost(), answer: { source: "later" as const, laterChosen: true as const }, settings: { formatIds: {}, times: {} } };
  const form = { direct: true, targets: [], usesOwnPost: false, exits: { publisherIds: ["a"], date: "2030-01-10", time: "18:00", post, publisherSettings: { formatIds: {}, times: {} }, additionalPublisherPosts: [later] } } as unknown as PromotionForm;
  expect(missingParts({ copy, form, channels, sources: {} })).toEqual([]);
  expect(missingParts({ copy, form: { ...form, exits: { ...form.exits, post: emptyCrossPromotionPost() } }, channels, sources: {} })).not.toEqual([]);
  expect(missingParts({ copy, form: { ...form, exits: { ...form.exits, additionalPublisherPosts: [{ ...later, answer: { source: "later" } }] } }, channels, sources: {} })).not.toEqual([]);
});

it("only accepts an explicitly deferred partner post, keeping old incomplete drafts missing", () => {
  const target = { telegramChannelId: "b", promoId: null, inviteLinkId: "" };
  const form = { direct: true, targets: [target], usesOwnPost: false, exits: { publisherIds: ["a"], date: "2030-01-10", time: "18:00", post, publisherSettings: { formatIds: {}, times: {} }, additionalPublisherPosts: [] } } as unknown as PromotionForm;
  expect(missingParts({ copy, form, channels, sources: { b: link("b") } })).not.toEqual([]);
  const deferred = { ...form, targets: [{ ...target, partnerPostLater: true as const }] };
  expect(missingParts({ copy, form: deferred, channels, sources: { b: link("b") } })).toEqual([]);
  expect(missingParts({ copy, form: { ...deferred, exits: { ...deferred.exits, post: emptyCrossPromotionPost() } }, channels, sources: { b: link("b") } })).not.toEqual([]);
});

it("shows every publication with a line per different time, its channels and its own post to open", () => {
  const { mine } = review(true, twice);
  expect(mine.map(({ title }) => title)).toEqual(["Publication 1", "Publication 2"]);
  // One line per different time or format, one for all when they agree.
  expect(mine[0].rows.map(([caption]) => caption)).toEqual(["Thu 10 Jan 18:00 · 1/24", "Fri 11 Jan 20:00 · 1/48", "Post"]);
  render(<>{mine.map(({ title, rows }) => <section key={title} aria-label={title}>{rows.map(([caption, value]) => <div key={caption}>{value}</div>)}</section>)}</>);
  const first = within(screen.getByRole("region", { name: "Publication 1" }));
  // The emoji of a title stays out of the review.
  expect(first.getByText("Channel a")).toBeTruthy();
  fireEvent.click(first.getByRole("button", { name: "Preview: Publication 1" }));
  expect(onPreview).toHaveBeenLastCalledWith(expect.objectContaining({ text: "Text" }), channels[0]);
  fireEvent.click(screen.getByRole("button", { name: "Preview: Publication 2" }));
  expect(onPreview).toHaveBeenLastCalledWith(expect.objectContaining({ text: "Second" }), channels[0]);
});

it("adds up only the forecasts that exist and says how many placements they cover", () => {
  const known = (exits: Partial<Exits>) => review(true, exits).forecast;
  expect(known(twice)).toEqual([
    ["Publication 1", "≈ 1,200\nknown for 1 of 2 placements"],
    ["Publication 2", "≈ 1,200\nknown for 1 of 2 placements"],
    ["Views in total", "≈ 2,400\nknown for 2 of 4 placements"],
  ]);
  expect(known({ publisherIds: ["b"], publisherSettings: { formatIds: { b: "b48" }, times: {} } })).toEqual([["Views in total", "no data yet"]]);
});

it("names the partner with their picture and username", () => {
  render(<>{review(true, {}).kind[0].rows[0][1]}</>);
  expect(screen.getByText("@partner")).toBeTruthy();
  expect(document.querySelector("img")?.getAttribute("src")).toContain("partner.jpg");
});

it("shows the links that are sent, not the shared one they replace", () => {
  const own = (id: string) => ({ id, url: `https://t.me/+own-${id}` });
  const linkRow = (publisherIds: string[], count = 1) => review(false, { publisherIds }, ["a", "b", "a"].slice(0, count).map((id) =>
    ({ telegramChannelId: id, promoId: null, inviteLinkId: `l-${id}`, publisherInviteLinks: { x: own("x"), gone: own("gone") } }))).creative[0].rows.at(-1);
  expect(linkRow(["x"])).toEqual(["Link", "Channel x: …e/+own-x"]);
  expect(linkRow(["x", "y"])).toEqual(["Link", "Link a\n…/t.me/+a\nChannel x: …e/+own-x"]);
  const { container, rerender } = render(<>{linkRow(["x"], 3)?.[1]}</>);
  expect(container).toHaveTextContent("Channel x: …e/+own-x");
  // Three or more channels are listed compactly, the shared address included.
  rerender(<>{linkRow(["x", "y"], 3)?.[1]}</>);
  expect(container).toHaveTextContent("Link a …/t.me/+a");
});

it("does not show an unrelated promo icon for later target channels", () => {
  const iconPromo = { id: "p", title: "Promo", iconPresentation: { type: "unicode", value: "🎯" } } as unknown as Promo;
  const targets = ["a", "b", "a"].map((id) => ({ telegramChannelId: id, promoId: "p", inviteLinkId: `l-${id}` }));
  const sources = Object.fromEntries(["a", "b"].map((id) => [id, { ...link(id), promo: iconPromo, promos: [iconPromo] }]));
  const { creative } = review(false, { publisherIds: ["x"] }, targets, sources);
  render(<>{creative[0].rows[1][1]}</>);
  expect(screen.queryByText("🎯")).not.toBeInTheDocument();
});

const promo = { id: "p", title: "Promo", text: "Read {{invite_link}}", imageUrls: [], buttonRows: [] } as unknown as NonNullable<TargetSource["promo"]>;
const showPosts = (direct: boolean, publisherIds: string[], target: Partial<CrossPromotionTargetInput>, source: Partial<TargetSource>) => {
  const { creative } = review(direct, { publisherIds }, [{ telegramChannelId: "a", promoId: "p", inviteLinkId: "l-a", ...target }],
    { a: { ...link("a"), promos: [promo], promo, ...source } });
  render(<>{creative[0].rows[0][1]}</>);
};

it("shows no post as ready while its link is missing", () => {
  showPosts(true, ["x"], {}, { link: undefined });
  showPosts(false, ["x"], {}, { link: undefined });
  expect(screen.queryByRole("button", { name: /Preview/ })).toBeNull();
});

it("shows the partner the post with the link that is sent", () => {
  showPosts(true, ["x"], {}, {});
  fireEvent.click(screen.getByRole("button", { name: "Preview: Channel a" }));
  expect(onPreview.mock.lastCall?.[0].text).toBe("Read https://t.me/+a");
});

it("opens one post for channels that get the same one", () => {
  showPosts(false, ["x", "y"], {}, {});
  fireEvent.click(screen.getByRole("button", { name: "Preview: Channel a" }));
  expect(onPreview).toHaveBeenLastCalledWith(expect.objectContaining({ text: "Read https://t.me/+a" }), channels[2]);
});
