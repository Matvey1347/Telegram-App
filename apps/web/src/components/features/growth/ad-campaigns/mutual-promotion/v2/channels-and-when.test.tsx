import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TelegramAdProduct } from "@telegram-system/shared";
import { I18nProvider } from "@/providers/i18n-provider";
import { telegramPublicationSchedulesApi, type TelegramChannel } from "@/lib/api";
import { emptyCrossPromotionPost } from "../../cross-promotion-plan-draft";
import { ChannelPicker, describeChannels } from "./channel-picker";
import { changePublication, exitSlots, publications, withPublishers, type Exits } from "./exits";
import { nearestVpSlot } from "./use-promotion-slots";
import { dayLabel, WhenStep } from "./when-step";

const channel = (id: string, currentSubscribersCount = 1000) => ({ id, title: `Channel ${id}`, currentSubscribersCount }) as TelegramChannel;
const channels = ["a", "b", "c", "d"].map((id) => channel(id));
const icon = { type: "unicode", value: "🌴" } as const;
const networks = [{ id: "n", name: "Net", iconPresentation: icon, channels: [{ id: "a" }, { id: "b" }, { id: "gone" }] }];

function Picker({ start = [] as string[], ...props }) {
  const [value, setValue] = useState(start);
  return <><ChannelPicker channels={channels} networks={networks} value={value} onChange={setValue} {...props} /><output>{value.join()}</output></>;
}

it("adds and removes a whole network and shows a partial choice as mixed", async () => {
  const user = userEvent.setup();
  render(<Picker start={["c"]} />);
  const net = screen.getByRole("button", { name: "Net 2" });
  expect(net).toHaveTextContent("🌴");
  expect(screen.getByRole("button", { name: /^All/ })).not.toHaveTextContent("🌴");
  await user.click(net);
  expect(screen.getByText("c,a,b")).toBeVisible();
  await user.click(screen.getByRole("checkbox", { name: /Channel a/ }));
  expect(net).toHaveAttribute("aria-pressed", "mixed");
  expect(screen.getByText(/Chosen: 2 channels, 2,000 subscribers/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Clear" }));
  expect(screen.queryByText(/Chosen/)).toBeNull();
});

it("offers the channels of the other side and hides excluded ones", async () => {
  const user = userEvent.setup();
  render(<Picker same={["a", "b"]} exclude={["d"]} />);
  expect(screen.queryByRole("checkbox", { name: /Channel d/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: /same channels as on my side: 2/ }));
  expect(screen.getByText("a,b")).toBeVisible();
});

it("names a long choice by its network or first two channels", () => {
  const copy = { locale: "en", say: (_: string, en: string) => en, count: (n: number) => `${n} channels` };
  expect(describeChannels(copy, ["b", "a"], channels, networks)).toBe("Net: 2 channels");
  expect(describeChannels(copy, ["a", "b", "c", "d"], channels, networks)).toBe("All channels: 4");
  expect(describeChannels(copy, ["a", "c"], channels, networks)).toBe("Channel a, Channel c");
});

beforeEach(() => vi.useFakeTimers({ now: new Date("2030-01-10T08:00:00Z"), toFake: ["Date"] }));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const products = { a: [{ id: "a24", name: "1/24", deleteAfterHours: 24 }], b: [{ id: "b24", name: "1/24", deleteAfterHours: 24 }] } as unknown as Record<string, TelegramAdProduct[]>;

function When({ repeatable = true, seen }: { repeatable?: boolean; seen: (exits: Exits) => void }) {
  const [exits, setExits] = useState(() => withPublishers({
    publisherIds: [], date: "2030-01-10", time: "18:00", post: emptyCrossPromotionPost(), additionalPublisherPosts: [],
    publisherSettings: { formatIds: {}, times: {} },
  }, ["a", "b"]));
  /** Puts a post into the last publication, as its own row would. */
  const write = () => setExits(changePublication(exits, publications(exits).at(-1)!.id, { post: { ...emptyCrossPromotionPost(), text: "Entered" } }));
  return <><WhenStep exits={exits} onChange={(next) => { seen(next); setExits(next); }} channels={channels} products={products}
    timezone="UTC" repeatable={repeatable} suggestTime={false} onSuggest={setExits} onTimeChosen={() => {}} />
    <button type="button" onClick={write}>Write a post</button><output>{publications(exits).map(({ post }) => post.text).join()}</output></>;
}

function renderWhen(repeatable = true, locale: "en" | "ru" = "en", early: "AVAILABLE" | "OCCUPIED" = "OCCUPIED") {
  const slot = (time: string, state: "AVAILABLE" | "OCCUPIED", postTitle?: string) => ({
    slotId: time, scheduledAt: `2030-01-10T${time}:00.000Z`, title: "", kind: "AD" as const, time, timezone: "UTC", state, postTitle,
  });
  vi.spyOn(telegramPublicationSchedulesApi, "occurrencesByChannels").mockResolvedValue({
    a: [slot("18:00", early, "Sample ad"), slot("20:00", "AVAILABLE")], b: [slot("18:00", "AVAILABLE"), slot("20:00", "AVAILABLE")],
  });
  const seen = vi.fn();
  render(<I18nProvider initialLocale={locale} preloadedCatalogs={{}}><QueryClientProvider client={new QueryClient()}><When repeatable={repeatable} seen={seen} /></QueryClientProvider></I18nProvider>);
  return () => seen.mock.lastCall![0] as Exits;
}

it("shows only slots free in every channel and offers to move from a taken one", async () => {
  const user = userEvent.setup(), last = renderWhen();
  expect(await screen.findByRole("alert")).toHaveTextContent("Sample ad");
  expect(screen.getByRole("button", { name: /^18:00/ })).toHaveAttribute("aria-pressed", "true");
  await user.click(screen.getByRole("button", { name: "Move to 20:00" }));
  expect(exitSlots(last()).map(({ time }) => time)).toEqual(["20:00", "20:00"]);
  expect(screen.getByText("The time is free.")).toBeVisible();
});

it("takes several days and one format for all channels", async () => {
  const user = userEvent.setup(), last = renderWhen();
  await user.click(screen.getByRole("button", { name: "Sat 12" }));
  await user.click(screen.getByRole("button", { name: "1/24" }));
  expect(new Set(exitSlots(last()).map(({ date }) => date))).toEqual(new Set(["2030-01-10", "2030-01-12"]));
  expect(last().additionalPublisherPosts[0].settings.formatIds).toEqual({ a: "a24", b: "b24" });
  expect(screen.getByText("The post is removed after 24 h.")).toBeVisible();
});

it("replaces the day and asks for no format when own channels are promoted", async () => {
  const user = userEvent.setup(), last = renderWhen(false);
  await user.click(screen.getByRole("button", { name: "Fri 11" }));
  expect(last()).toMatchObject({ date: "2030-01-11", additionalPublisherPosts: [] });
  expect(screen.queryByRole("heading", { name: "Format" })).toBeNull();
});

it("never offers a time that has passed, even if its slot is free", async () => {
  vi.setSystemTime(new Date("2030-01-10T19:00:00Z"));
  renderWhen(true, "en", "AVAILABLE");
  expect(await screen.findByRole("button", { name: /^20:00/ })).toBeVisible();
  // The chosen 18:00 is shown as an own time with a warning, not among the slots.
  expect(screen.queryByRole("button", { name: "Custom" })).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent("This time has passed");
});

it("speaks Russian: the zone in words, short days and the seeded format", async () => {
  products.a.push({ id: "aKeep", name: "No auto-delete" } as TelegramAdProduct);
  products.b.push({ id: "bKeep", name: "No auto-delete" } as TelegramAdProduct);
  renderWhen(true, "ru");
  expect(await screen.findByRole("button", { name: "Без удаления" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Сегодня" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Пт 11" })).toBeVisible();
  expect(screen.queryByText("No auto-delete")).toBeNull();
  expect(dayLabel("2030-01-25", "ru", "2030-01-10")).toBe("Пт 25 янв.");
});

it("shows the avatar of every channel in the per-channel settings", async () => {
  const user = userEvent.setup();
  renderWhen(false);
  await user.click(screen.getByText("Different per channel"));
  const headers = screen.getAllByText(/^Channel [ab]$/).map((title) => title.closest("header")).filter(Boolean);
  expect(headers).toHaveLength(2);
  for (const header of headers) expect(header!.querySelector("[aria-hidden]")).toHaveTextContent(/^C[AB]$/);
});

it("marks every saved slot free or taken and never lets a taken one be chosen", async () => {
  const user = userEvent.setup(), last = renderWhen();
  const free = await screen.findByRole("button", { name: /^20:00/ }), taken = screen.getByRole("button", { name: /^18:00/ });
  expect(taken).toBeDisabled();
  expect(taken).toHaveTextContent("taken");
  expect(free).toHaveTextContent("free");
  await user.click(free);
  expect(exitSlots(last()).map(({ time }) => time)).toEqual(["20:00", "20:00"]);
});

it("asks the main time only about the days that follow it", async () => {
  const slot = (date: string, state: "AVAILABLE" | "OCCUPIED") => ({
    slotId: date, scheduledAt: `${date}T10:00:00.000Z`, title: "", kind: "AD" as const, time: "10:00", timezone: "UTC", state,
  });
  // Monday is free, Tuesday is taken, but the Tuesday repeat already has its own 15:00.
  vi.spyOn(telegramPublicationSchedulesApi, "occurrencesByChannels").mockResolvedValue({ a: [slot("2030-01-14", "AVAILABLE"), slot("2030-01-15", "OCCUPIED")] });
  const settings = (date: string, time: string) => ({ formatIds: {}, dates: { a: date }, times: { a: time } });
  const exits: Exits = { publisherIds: ["a"], date: "2030-01-14", time: "18:00", post: emptyCrossPromotionPost(), publisherSettings: settings("2030-01-14", "18:00"),
    additionalPublisherPosts: [{ id: "tue", timeChosen: true, post: emptyCrossPromotionPost(), settings: settings("2030-01-15", "15:00") }] };
  render(<I18nProvider initialLocale="en" preloadedCatalogs={{}}><QueryClientProvider client={new QueryClient()}>
    <WhenStep exits={exits} onChange={() => {}} channels={channels} products={products} timezone="UTC" repeatable suggestTime={false} onSuggest={() => {}} onTimeChosen={() => {}} />
  </QueryClientProvider></I18nProvider>);
  expect(await screen.findByRole("button", { name: /^10:00/ })).toBeEnabled();
});

it("asks each channel about its own day", async () => {
  const slot = (date: string, time: string, state: "AVAILABLE" | "OCCUPIED") => ({
    slotId: date + time, scheduledAt: `${date}T${time}:00.000Z`, title: "", kind: "AD" as const, time, timezone: "UTC", state,
  });
  // Channel b goes out on Tuesday: 10:00 is free for it on Monday only, 12:00 is taken only where nobody goes.
  vi.spyOn(telegramPublicationSchedulesApi, "occurrencesByChannels").mockResolvedValue({
    a: [slot("2030-01-14", "10:00", "AVAILABLE"), slot("2030-01-14", "12:00", "AVAILABLE"), slot("2030-01-15", "12:00", "OCCUPIED")],
    b: [slot("2030-01-14", "10:00", "AVAILABLE"), slot("2030-01-15", "10:00", "OCCUPIED"), slot("2030-01-15", "12:00", "AVAILABLE")],
  });
  const exits: Exits = { publisherIds: ["a", "b"], date: "2030-01-14", time: "18:00", post: emptyCrossPromotionPost(), additionalPublisherPosts: [],
    publisherSettings: { formatIds: {}, dates: { a: "2030-01-14", b: "2030-01-15" }, times: { a: "18:00", b: "18:00" } } };
  render(<I18nProvider initialLocale="en" preloadedCatalogs={{}}><QueryClientProvider client={new QueryClient()}>
    <WhenStep exits={exits} onChange={() => {}} channels={channels} products={products} timezone="UTC" repeatable suggestTime={false} onSuggest={() => {}} onTimeChosen={() => {}} />
  </QueryClientProvider></I18nProvider>);
  expect(await screen.findByRole("button", { name: /^10:00/ })).toBeDisabled();
  expect(screen.getByRole("button", { name: /^12:00/ })).toBeEnabled();
});

it("asks for the channels first instead of saying that they have no slots and no common format", () => {
  const exits: Exits = { publisherIds: [], date: "2030-01-14", time: "18:00", post: emptyCrossPromotionPost(), additionalPublisherPosts: [], publisherSettings: { formatIds: {}, times: {} } };
  render(<I18nProvider initialLocale="en" preloadedCatalogs={{}}><QueryClientProvider client={new QueryClient()}>
    <WhenStep exits={exits} onChange={() => {}} channels={channels} products={products} timezone="UTC" repeatable suggestTime={false} onSuggest={() => {}} onTimeChosen={() => {}} />
  </QueryClientProvider></I18nProvider>);
  expect(screen.getByRole("status")).toHaveTextContent("Choose the channels first");
  expect(screen.queryByText(/No free slots|share no format/)).toBeNull();
  expect(screen.queryByRole("heading", { name: "Format" })).toBeNull();
});

it("asks before a tapped day takes away what was entered for it, and takes an untouched day off at once", async () => {
  const user = userEvent.setup(), last = renderWhen(), chip = (name: string) => screen.getByRole("button", { name });
  await user.click(chip("Fri 11"));
  await user.click(chip("Sat 12"));
  await user.click(chip("Fri 11"));
  expect(chip("Fri 11")).toHaveAttribute("aria-pressed", "false");
  await user.click(chip("Write a post"));
  await user.dblClick(chip("Sat 12"));
  // However many taps, the question stays and only its own button erases.
  expect(chip("Sat 12")).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("Take the day off: Sat 12?")).toBeVisible();
  await user.click(chip("Keep"));
  expect(screen.queryByText(/Take the day off/)).toBeNull();
  expect(screen.getByText(",Entered")).toBeVisible();
  await user.click(chip("Sat 12"));
  await user.click(chip("Take off"));
  expect(publications(last()).map(({ date }) => date)).toEqual(["2030-01-10"]);
});

it("starts a mutual promotion on the nearest free slot kept for it and leaves a chosen day alone", async () => {
  const place = (date: string, time: string, state: string, forVp?: boolean) =>
    ({ slotId: time, scheduledAt: `${date}T${time}:00.000Z`, title: "", kind: "AD", time, timezone: "UTC", state, ...(forVp ? { forVp } : {}) });
  const week = ["2030-01-14", "2030-01-15", "2030-01-16"];
  const at = (busy: string[]) => week.flatMap((date) => [place(date, "14:10", busy.includes(date) ? "OCCUPIED" : "AVAILABLE", true), place(date, "18:10", "AVAILABLE")]);
  vi.useFakeTimers({ now: new Date("2030-01-14T08:00:00Z"), toFake: ["Date"] });
  vi.spyOn(telegramPublicationSchedulesApi, "occurrencesByChannels").mockResolvedValue({ a: at(["2030-01-14"]), b: at(["2030-01-15"]) } as never);
  const suggested = vi.fn(), dayChosen = vi.fn();
  const step = (suggestDay: boolean) => <QueryClientProvider client={new QueryClient()}>
    <WhenStep exits={withPublishers({ publisherIds: [], date: "2030-01-15", time: "10:00", publisherSettings: { formatIds: {}, times: {} }, post: emptyCrossPromotionPost(), additionalPublisherPosts: [] }, ["a", "b"])}
      onChange={() => {}} channels={[]} products={{}} timezone="UTC" repeatable suggestTime suggestDay={suggestDay} onSuggest={suggested} onTimeChosen={() => {}} onDayChosen={dayChosen} />
  </QueryClientProvider>;
  const view = render(step(true));
  await waitFor(() => expect(suggested).toHaveBeenCalledWith(expect.objectContaining({ date: "2030-01-16", time: "14:10" })));
  fireEvent.click(screen.getByRole("button", { name: "Today" }));
  expect(dayChosen).toHaveBeenCalled();
  view.unmount();
  suggested.mockClear();
  render(step(false));
  // The 14:10 of that day is taken in one of the channels.
  await waitFor(() => expect(suggested).toHaveBeenCalledWith(expect.objectContaining({ date: "2030-01-15", time: "18:10" })));
  vi.useRealTimers();
});

it("does not look past the last day in the workspace time zone", () => {
  const slot = (scheduledAt: string) => ({ slotId: "s", scheduledAt, title: "", kind: "AD", time: "00:30", timezone: "Europe/Warsaw", state: "AVAILABLE", forVp: true });
  const nearest = (at: string) => nearestVpSlot({ a: [slot(at)] } as never, "Europe/Warsaw", "2030-01-28");
  expect(nearest("2030-01-27T23:30:00.000Z")).toEqual({ date: "2030-01-28", time: "00:30" });
  expect(nearest("2030-01-28T23:30:00.000Z")).toBeUndefined();
});
