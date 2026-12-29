import { expect, it } from "vitest";
import type { AdSaleClientLink } from "../../ad-sale-client-link";
import { saleProblem } from "./sale-problems";
import type { NewSale } from "./shared";

const link = (over: Partial<AdSaleClientLink> = {}): AdSaleClientLink => ({ advertiserId: "dima", linkId: "a", label: "A", own: {}, ...over });
const copied = (text: string, over: object = {}) => ({ title: "Food", text, imageUrls: [], buttonRows: [], promoId: "food", creativeFor: "dima|a", creativeLink: "https://t.me/+a", ...over });
/** One post for every publication, as the shared mode keeps it. */
const problem = (draft: object, over: object = {}, keys = ["p1"]) => saleProblem({
  advertiserContact: "", leads: true, postMode: "shared", clientLink: link(), selectedAdvertiserId: "dima",
  placements: keys.map(key => ({ key, managedPostDraft: draft, inviteLinkUrl: "" })), ...over,
} as unknown as NewSale, "post");

it("lets a creative with the client's link through, next to the other links it had", () => {
  expect(problem(copied("Join https://t.me/+a"))).toBeNull();
  expect(problem(copied("Run https://t.me/+one or https://t.me/+a"))).toBeNull();
});

it("stops while it is not answered which of the creative's links is the client's, also in a restored draft", () => {
  const open = copied("Run https://t.me/+one or https://t.me/two");
  expect(problem(open)).toBe("newSale.creativeLinkOpen");
  expect(problem(JSON.parse(JSON.stringify(open)))).toBe("newSale.creativeLinkOpen");
  expect(problem(copied("Run https://t.me/+one", { creativeLink: undefined }))).toBe("newSale.creativeStale");
});

it("stops when the client's link was replaced with another one by hand", () => {
  expect(problem(copied("Join https://t.me/+other"))).toBe("newSale.creativeLinkOpen");
});

it("never shares one creative's post between publications with different links, whichever they are", () => {
  const keys = ["p1", "p2"], post = copied("Join https://t.me/+a");
  expect(problem(post, {}, keys)).toBeNull();
  for (const own of ["b", "c", ""]) {
    const clientLink = link({ own: { p2: own } });
    for (const creativeFor of ["dima|a", "dima|", "dima|mixed"])
      expect(problem({ ...post, creativeFor }, { clientLink }, keys)).toBe("newSale.creativeMixedLinks");
  }
});

it("holds separate posts to the link of their own publication", () => {
  const clientLink = link({ own: { p2: "b" } });
  const placements = (second: object) => [{ key: "p1", managedPostDraft: copied("Join https://t.me/+a") }, { key: "p2", managedPostDraft: second }];
  const separate = { postMode: "individual", clientLink };
  expect(problem({}, { ...separate, placements: placements(copied("Join https://t.me/+a")) })).toBe("newSale.creativeStale");
  expect(problem({}, { ...separate, placements: placements(copied("Join https://t.me/+b", { creativeFor: "dima|b", creativeLink: "https://t.me/+b" })) })).toBeNull();
});

it("holds the post to the buyer and link it was written for, and only for lead deals with a post", () => {
  const post = copied("Join https://t.me/+a"), other = { clientLink: link({ linkId: "b" }) };
  expect(problem(post, other)).toBe("newSale.creativeStale");
  expect(problem(post, { selectedAdvertiserId: "olya" })).toBe("newSale.creativeStale");
  expect(problem(post, { ...other, postMode: "none" })).toBeNull();
  expect(problem(post, { ...other, leads: false })).toBeNull();
});

it("still asks for the missing link of a creative without a client's link", () => {
  const none = { clientLink: link({ linkId: "" }) };
  const post = copied("Join {{invite_link}}", { creativeFor: "dima|", creativeLink: undefined });
  expect(problem(post, none)).toBe("newSale.problem.link");
  expect(problem({ ...post, text: "Join https://t.me/+old" }, none)).toBeNull();
});

const go = (url: string) => ({ buttonRows: [[{ text: "Go", url }]] });
it.each([
  ["only another site", copied("Go https://example.com/offer"), "newSale.creativeLinkOpen"],
  ["another site in a button", copied("Go", go("https://example.com/offer")), "newSale.creativeLinkOpen"],
  ["no address at all", copied("Go"), "newSale.creativeLinkAbsent"],
  ["the client's link next to another site", copied("Go https://example.com/offer", go("t.me/+a")), null],
  ["the client's link in a named one", copied("[Go](https://t.me/+a)"), null],
  ["an address that only begins like the client's", copied("Go https://t.me/+ab"), "newSale.creativeLinkOpen"],
])("lets a creative go only with the client's link in it: %s", (_, post, answer) => expect(problem(post)).toBe(answer));

it("holds the post to a client's link that is not of Telegram too", () => {
  for (const creativeLink of ["https://shop.example/join?x=1&y=2", "https://shop.example/join_(new)"]) {
    expect(problem(copied(`Go ${creativeLink}.`, { creativeLink }))).toBeNull();
    expect(problem(copied("Go", { creativeLink, ...go(creativeLink) }))).toBeNull();
    expect(problem(copied("Go https://t.me/+old", { creativeLink }))).toBe("newSale.creativeLinkOpen");
    expect(problem(copied("Go", { creativeLink }))).toBe("newSale.creativeLinkAbsent");
  }
});

it("does not accept an address that only contains a bracketed client link", () => {
  const creativeLink = "https://shop.example/join_(new)";
  expect(problem(copied(`Go ${creativeLink}evil`, { creativeLink }))).toBe("newSale.creativeLinkOpen");
  expect(problem(copied(`Go prefix${creativeLink}`, { creativeLink }))).toBe("newSale.creativeLinkAbsent");
  expect(problem(copied(`Go ${creativeLink}.`, { creativeLink }))).toBeNull();
  expect(problem(copied(`Go **${creativeLink}**`, { creativeLink }))).toBeNull();
  expect(problem(copied(`Go ${creativeLink}.evil`, { creativeLink }))).toBe("newSale.creativeLinkOpen");
  expect(problem(copied(`Go https://evil.example/?next=${creativeLink}`, { creativeLink }))).not.toBeNull();
  expect(problem(copied("", { creativeLink, formattedHtml: `<a href="https://evil.example/?next=${creativeLink}">Go</a>` }))).not.toBeNull();
  expect(problem(copied("", { creativeLink, formattedHtml: `<a href="${creativeLink}">Go</a>` }))).toBeNull();
  for (const marker of ["__", "++", "`", "~~"]) {
    expect(problem(copied(`Go ${marker}${creativeLink}${marker}`, { creativeLink }))).toBeNull();
  }
});
