import { screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import type { Account, TelegramChannel, TelegramChannelNetwork } from "@/lib/api";
import { useI18n } from "@/providers/i18n-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import { saleSummary } from "./sale-summary";
import type { NewSale } from "./shared";

const image = (id: string) => ({ type: "image" as const, id, url: `https://img.test/${id}.png` });
const channels = [{ id: "a", title: "City", photoUrl: "https://img.test/city.png" }, { id: "b", title: "News" }, { id: "c", title: "Other" }] as TelegramChannel[];
const base = {
  leads: false, externalSale: false, saleOrigin: "REPEAT", paymentCurrency: "UAH", paymentAmount: 1050, accountId: "acc", financeSkipped: false,
  paymentDate: "2026-06-15", paymentTime: "16:54", advertiserContact: "", externalChannelOwner: "", leadPricing: { price: "", count: "" },
  selectedAdvertiserId: "client", selectedAdvertiser: { id: "client", displayName: "Ann Lee", photoUrl: "https://img.test/ann.png" },
  effectiveChannelIds: ["a", "b"], productsByChannelId: {},
  placements: [{ channelId: "a", date: "2026-06-15", time: "18:10" }, { channelId: "b", date: "2026-06-16", time: "18:10" }],
} as unknown as NewSale;

function Review({ sale, networks, seller = true, clientLinks }: { sale: NewSale; networks: TelegramChannelNetwork[]; seller?: boolean; clientLinks?: Parameters<typeof saleSummary>[0]["clientLinks"] }) {
  const summary = saleSummary({ sale, i18n: useI18n(), accounts: [{ id: "acc", name: "Card", currency: "UAH", iconPresentation: image("card") }] as unknown as Account[],
    channels, networks, timezone: "UTC", clientLinks, member: seller ? { user: { name: "Sam" }, avatarPresentation: image("sam") } : undefined });
  return Object.values(summary).flat().map(([caption, value], index) => <section key={index} aria-label={caption}>{value}</section>);
}
const row = (name: string) => screen.getAllByRole("region", { name })[0];
const pictures = (name: string) => [...row(name).querySelectorAll("img")].map(img => img.getAttribute("src")?.match(/img\.test(?:\/|%2F)(\w+)/)?.[1]);

it("puts the photos of the client, the seller, the channels and the account next to their names", () => {
  renderWithI18n(<Review sale={base} networks={[]} />);
  expect(pictures("Client")).toEqual(["ann"]);
  expect(pictures("Sold by")).toEqual(["sam"]);
  expect(pictures("Account")).toEqual(["card"]);
  expect(pictures("Channels")).toEqual(["city"]);
  // A channel without a photo shows its initials.
  expect(within(row("Channels")).getByText("N")).toBeInTheDocument();
  expect(row("Origin")).toHaveTextContent("🔁");
  // Every other line has its own icon, one for each outing.
  for (const [name, count] of [["Publications", 2], ["Amount", 1], ["Paid", 1], ["Post", 1]] as const) {
    expect(row(name).querySelectorAll("svg")).toHaveLength(count);
  }
});

it("shows the network's own icon instead of its channels, and initials of a client without a photo", () => {
  const network = { id: "n", name: "Local", iconPresentation: image("local"), channels: [{ id: "a" }, { id: "b" }] } as unknown as TelegramChannelNetwork;
  renderWithI18n(<Review networks={[network]} seller={false}
    sale={{ ...base, selectedAdvertiserId: null, selectedAdvertiser: null, advertiserContact: "Boris Kim" } as unknown as NewSale} />);
  expect(pictures("Channels")).toEqual(["local"]);
  expect(within(row("Client")).getByText("BK")).toBeInTheDocument();
});

it.each([
  ["all left open", [{}, { postSource: "bot" }], ["Add later"]],
  ["a source without its post", [{ postSource: "write", managedPostDraft: { text: " ", imageUrls: [], buttonRows: [] } }, { postSource: "creative" }], ["Add later"]],
  ["all without a post on purpose", [{ postSource: "none" }, { postSource: "none" }], ["No post"]],
  ["different answers", [{ postSource: "later" }, { postSource: "none" }], [/^Add later: City, .*18:10$/, /^No post: News, .*18:10$/]],
  ["one post of two", [{ managedPostDraft: { text: "Post", imageUrls: [], buttonRows: [] } }, {}], ["Post added: 1 of 2", /^Add later: News, .*18:10$/]],
])("says about the post what will be recorded: %s", (_name, answers, lines) => {
  renderWithI18n(<Review networks={[]} sale={{ ...base, placements: base.placements.map((item, index) => ({ ...item, ...answers[index] })) } as unknown as NewSale} />);
  const shown = [...row("Post").querySelectorAll("svg")].map(icon => icon.parentElement?.textContent?.trim());
  expect(shown).toEqual(lines.map(line => typeof line === "string" ? line : expect.stringMatching(line)));
});

it("says that the money comes later instead of when it came, with or without an account (#9888)", () => {
  const { unmount } = renderWithI18n(<Review sale={{ ...base, paymentLater: true }} networks={[]} />);
  expect(row("Payment")).toHaveTextContent("later");
  expect(row("Account")).toHaveTextContent("Card");
  expect(screen.queryByRole("region", { name: "Paid" })).toBeNull();
  unmount();
  renderWithI18n(<Review sale={{ ...base, paymentLater: true, accountId: "" }} networks={[]} />);
  expect(row("Account")).toHaveTextContent("—");
});

it("names the client's link of a leads deal only for the client it was chosen for", () => {
  const leads = { ...base, leads: true, placements: base.placements.map((item, index) => ({ ...item, key: `p${index}` })) };
  const clientLink = { advertiserId: "client", linkId: "link-1", label: "🍳 Cooking", own: { p1: "link-2" } };
  const { unmount } = renderWithI18n(<Review networks={[]} sale={{ ...leads, clientLink } as unknown as NewSale} />);
  expect(row("Client's link")).toHaveTextContent(/^Cooking · own links: 1$/);
  expect(row("Client's link").querySelectorAll("svg")).toHaveLength(1);
  unmount();
  renderWithI18n(<Review networks={[]} sale={{ ...leads, clientLink: { ...clientLink, advertiserId: "other" } } as unknown as NewSale} />);
  expect(screen.queryByRole("region", { name: "Client's link" })).toBeNull();
});

it("shows the matched advertised channel beside the post, and reports unknown without a match", () => {
  const { unmount } = renderWithI18n(<Review networks={[]} sale={{ ...base, leads: true } as unknown as NewSale} />);
  expect(row("Advertises")).toHaveTextContent("Channel not identified");
  unmount();
  const links = [{ id: "l", advertiserId: "client", channelId: "c", channelName: "Client channel", channelPhotoUrl: "https://img.test/channel.png", url: "https://t.me/target" }] as NonNullable<Parameters<typeof saleSummary>[0]["clientLinks"]>;
  const sale = { ...base, leads: true, placements: [{ ...base.placements[0], managedPostDraft: { text: "https://t.me/target", buttonRows: [] } }] } as unknown as NewSale;
  renderWithI18n(<Review networks={[]} sale={sale} clientLinks={links} />);
  expect(row("Advertises")).toHaveTextContent("Client channel");
  expect(pictures("Advertises")).toEqual(["channel"]);
});

it("prefers the chosen or primary-card link when another card has the same URL", () => {
  const links = [
    { id: "l", advertiserId: "client", channelId: "c", channelName: "Primary", url: "https://t.me/target" },
    { id: "other", advertiserId: "peer", channelId: "d", channelName: "Chosen", url: "https://t.me/target" },
  ] as NonNullable<Parameters<typeof saleSummary>[0]["clientLinks"]>;
  const sale = { ...base, leads: true, placements: [{ ...base.placements[0], key: "p", managedPostDraft: { text: "https://t.me/target", buttonRows: [] } }] } as unknown as NewSale;
  const view = renderWithI18n(<Review networks={[]} sale={sale} clientLinks={links} />);
  expect(row("Advertises")).toHaveTextContent("Primary");
  view.rerender(<Review networks={[]} clientLinks={links} sale={{ ...sale, clientLink: { advertiserId: "client", linkId: "other", label: "Chosen", own: {} } } as NewSale} />);
  expect(row("Advertises")).toHaveTextContent("Chosen");
});
