import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, renderHook, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { TelegramAdvertiserLink } from "@telegram-system/shared";
import { I18nProvider } from "@/providers/i18n-provider";
import { hasMeaningfulAdSaleDraft, type AdSaleModalDraft } from "../../ad-sale-modal-draft";
import { ClientLinkChoice } from "./client-link-choice";
import type { NewSale } from "./shared";
import { useOnlyClientLink } from "./use-only-client-link";

const link = (id: string, channelId: string) => ({ id, channelId, advertiserId: "buyer", channelName: channelId, url: `https://t.me/+${id}`,
  addedOn: "2027-01-01", archivedAt: null, lastUsedAt: null, plannedAt: null }) as TelegramAdvertiserLink;
const list = (links: TelegramAdvertiserLink[], selected?: string) => <QueryClientProvider client={new QueryClient()}><I18nProvider initialLocale="en">
  <ClientLinkChoice links={links} selected={selected} choose={vi.fn()} /></I18nProvider></QueryClientProvider>;
const folds = () => [...document.querySelectorAll("details")].map(item => item.open);

it("opens the channel chosen on the first step with its link marked, and follows another choice", () => {
  const links = [link("a", "General"), link("b", "Informer"), link("c", "Informer")];
  const { rerender } = render(list(links, "a"));
  expect(folds()).toEqual([true, false]);
  expect(screen.getByRole("radio", { name: /\+a/ })).toBeChecked();
  rerender(list(links, "c"));
  expect(folds()).toEqual([false, true]);
});

it("keeps the only channel open and several channels closed while nothing is chosen", () => {
  const { unmount } = render(list([link("a", "General")]));
  expect(folds()).toEqual([true]);
  unmount();
  render(list([link("a", "General"), link("b", "Informer")]));
  expect(folds()).toEqual([false, false]);
});

const filled = (sale: object, links: TelegramAdvertiserLink[]) => {
  const setClientLink = vi.fn();
  renderHook(() => useOnlyClientLink({ sale: { leads: true, selectedAdvertiserId: "buyer", clientLink: null, placements: [], setClientLink, ...sale } as unknown as NewSale, links, enabled: true }));
  return setClientLink.mock.calls[0]?.[0];
};

it("chooses the client's only link, also after another client", () => {
  const expected = { advertiserId: "buyer", linkId: "a", urls: { a: "https://t.me/+a" }, fromPost: true, auto: true };
  expect(filled({}, [link("a", "General")])).toMatchObject(expected);
  expect(filled({ clientLink: { advertiserId: "previous", linkId: "x", label: "", own: {} } }, [link("a", "General")])).toMatchObject(expected);
  expect(filled({ clientLink: { advertiserId: "", manualFor: "@new", linkId: "", label: "", own: {} } }, [link("a", "General")])).toMatchObject(expected);
});

it("does not replace a choice, touch a written post or guess among several links", () => {
  const only = [link("a", "General")];
  expect(filled({ clientLink: { advertiserId: "buyer", linkId: "hand", label: "", own: {} } }, only)).toBeUndefined();
  expect(filled({ placements: [{ managedPostDraft: { text: "Ready", imageUrls: [] } }] }, only)).toBeUndefined();
  expect(filled({ leads: false }, only)).toBeUndefined();
  expect(filled({}, [...only, link("b", "Informer")])).toBeUndefined();
});

it("is no answer of the seller, so looking at a draft does not change it", () => {
  const draft = { clientLink: null, placements: [] } as unknown as AdSaleModalDraft, clientLink = filled({}, [link("a", "General")]);
  expect(hasMeaningfulAdSaleDraft({ ...draft, clientLink }, draft)).toBe(false);
  expect(hasMeaningfulAdSaleDraft({ ...draft, clientLink: { ...clientLink, auto: undefined } }, draft)).toBe(true);
});
