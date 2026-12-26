import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import { I18nProvider } from "@/providers/i18n-provider";
import { emptyCrossPromotionPost } from "../../cross-promotion-plan-draft";
import { changePublication, publications, type Exits } from "./exits";
import { WhenStep } from "./when-step";

const skips = vi.hoisted(() => [] as number[]);
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "ws", access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("@/components/features/operations/dashboard/v2/use-day-calendar", () => ({ useDayCalendar: (skip: number) => {
  skips.push(skip);
  return {
    now: new Date("2030-01-10T08:00:00Z"), refreshNow: () => {}, timezone: "UTC", channels: [{ id: "a", title: "Channel a" }], postableChannels: [],
    days: [0, 1, 2, 3, 4].map((day) => new Date(Date.UTC(2030, 0, 10 + skip + day)).toISOString().slice(0, 10)),
    items: [], slots: {}, loading: false, failed: false, retry: () => {},
  };
} }));
beforeEach(() => vi.useFakeTimers({ now: new Date("2030-01-10T08:00:00Z"), toFake: ["Date"] }));
afterEach(() => { vi.useRealTimers(); });

function When({ repeatable, text = "" }: { repeatable: boolean; text?: string }) {
  const [exits, setExits] = useState<Exits>(() => ({
    publisherIds: [], date: "2030-01-10", time: "18:00", post: emptyCrossPromotionPost(), additionalPublisherPosts: [], publisherSettings: { formatIds: {}, times: {} },
  }));
  return <><WhenStep exits={exits} onChange={setExits} channels={[]} products={{}} timezone="UTC" repeatable={repeatable} suggestTime={false} onSuggest={setExits} onTimeChosen={() => {}} />
    <button type="button" onClick={() => setExits(changePublication(exits, publications(exits).at(-1)!.id, { post: { ...emptyCrossPromotionPost(), text } }))}>Write a post</button>
    <output>{publications(exits).map(({ date }) => date).join()}</output></>;
}
const show = (repeatable: boolean, text?: string) => render(<I18nProvider initialLocale="en" preloadedCatalogs={{}}><QueryClientProvider client={new QueryClient()}>
  <When repeatable={repeatable} text={text} /></QueryClientProvider></I18nProvider>);
const press = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
/** The same days are behind the calendar as chips. */
const inCalendar = (name: string | RegExp) => userEvent.click(within(screen.getByRole("dialog", { name: "Calendar" })).getByRole("button", { name }));

it("adds several days from the calendar, later weeks included, and asks before it erases one", async () => {
  show(true, "Entered");
  await press("Open the calendar");
  await screen.findByRole("dialog", { name: "Calendar" });
  await inCalendar("Sat 12");
  await inCalendar("Pick the day: Sat 12");
  await inCalendar("Next days");
  expect(skips.at(-1)).toBe(5);
  await inCalendar(/^Pick the day/);
  expect(screen.getByText("2030-01-10,2030-01-12,2030-01-15")).toBeInTheDocument();
  await inCalendar("Back");
  await press("Write a post");
  await press("Open the calendar");
  await inCalendar("Next days");
  await inCalendar(/^Take the day off/);
  // The question is under the calendar, so the calendar steps aside; nothing is erased yet.
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent("Take the day off");
  expect(screen.getByText("2030-01-10,2030-01-12,2030-01-15")).toBeInTheDocument();
});

it("closes with the one day own channels go out on", async () => {
  show(false);
  await press("Open the calendar");
  await screen.findByRole("dialog", { name: "Calendar" });
  await inCalendar("Fri 11");
  await inCalendar("Pick the day: Fri 11");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText("2030-01-11")).toBeInTheDocument();
});

it.each([["ru", "Выбрать другую дату"], ["en", "Select another date"]] as const)("names the other date picker in the interface language: %s", (locale, name) => {
  render(<I18nProvider initialLocale={locale} preloadedCatalogs={{}}><QueryClientProvider client={new QueryClient()}>
    <When repeatable />
  </QueryClientProvider></I18nProvider>);
  expect(screen.getByRole("button", { name })).toBeVisible();
});
