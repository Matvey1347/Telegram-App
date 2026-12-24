import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, within } from "@testing-library/react";
import { useRef, useState, type ComponentProps } from "react";
import { expect, it, vi } from "vitest";
import { renderWithI18n } from "@/test/render-with-i18n";
import type { SalePlacementDraft } from "../../ad-sale-types";
import type { NewSale } from "./shared";
import { PlacementSettings } from "./placement-settings";
import { useFreeTimes, useSuggestedTime } from "./use-free-times";
import { WhenStep } from "./when-step";

const api = vi.hoisted(() => ({ occurrencesByChannels: vi.fn() }));
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), telegramPublicationSchedulesApi: api }));

const slot = (time: string, state = "AVAILABLE", date = day, kind = "AD") => ({ slotId: time, kind, state, time, timezone: "UTC", scheduledAt: `${date}T${time}:00.000Z` });
const day = "2099-06-15", products = [{ id: "p1", name: "1/24" }];
const placement = (channelId: string) => ({ key: `placement:${channelId}:${day}`, channelId, date: day, time: "12:00", timezone: "UTC", productId: "p1" }) as SalePlacementDraft;
const channels = [{ id: "c1", title: "City" }, { id: "c2", title: "News" }] as never;
const onEdit = vi.fn();
const times = () => screen.getByTestId("times").textContent;
const turn = () => fireEvent.click(screen.getByText("turn"));

function Steps({ timeTouchedRef, date = day }: { timeTouchedRef: { current: boolean }; date?: string }) {
  const [step, setStep] = useState<"when" | "settings">("when");
  const dayTouchedRef = useRef(true);
  const [items, setItems] = useState([placement("c1"), placement("c2")].map(item => ({ ...item, date })));
  const sale = { placements: items, setPlacements: setItems, placementDates: [date], effectiveChannelIds: ["c1", "c2"], commonFormats: products,
    productsByChannelId: { c1: products, c2: products }, networkPricing: { mode: "total" } } as unknown as NewSale;
  const free = useFreeTimes({ channelIds: ["c1", "c2"], dates: [date], timezone: "UTC", enabled: true });
  useSuggestedTime({ sale, times: free, timeTouchedRef, dayTouchedRef, enabled: true });
  return <>
    <output data-testid="times">{items.map(item => item.time).join()}</output>
    <button onClick={() => setStep(step === "when" ? "settings" : "when")}>turn</button>
    {step === "when" ? <WhenStep sale={sale} channels={channels} timezone="UTC" times={free} timeTouchedRef={timeTouchedRef}
      dayTouchedRef={dayTouchedRef} onEdit={onEdit} />
      : <PlacementSettings sale={sale} channels={channels} prices={false} timeTouchedRef={timeTouchedRef} onEdit={onEdit} />}
  </>;
}

it("suggests a free time, but never over a time set for a single placement", async () => {
  api.occurrencesByChannels.mockResolvedValue({ c1: [slot("18:00")], c2: [slot("18:00")] });
  renderWithI18n(<QueryClientProvider client={new QueryClient()}><Steps timeTouchedRef={{ current: false }} /></QueryClientProvider>);
  await vi.waitFor(() => expect(times()).toBe("18:00,18:00"));
  expect(onEdit).not.toHaveBeenCalled();
  turn();
  fireEvent.change(screen.getByLabelText(`Time: City, ${day}`), { target: { value: "09:30" } });
  expect(onEdit).toHaveBeenCalled();
  turn();
  await screen.findByRole("button", { name: "18:00" });
  expect(times()).toBe("09:30,18:00");
  expect(screen.getByRole("region", { name: "Time, UTC" })).toHaveTextContent("Slots free in every chosen channel are shown.");
});

const chips = () => within(screen.getByRole("region", { name: "Time, UTC" })).getAllByRole("button").map(item => item.textContent);
const show = (props: Partial<ComponentProps<typeof Steps>> = {}) =>
  renderWithI18n(<QueryClientProvider client={new QueryClient()}><Steps timeTouchedRef={{ current: false }} {...props} /></QueryClientProvider>);

it("offers the ad slots of the publication schedule, without busy ones, posts and times free in one channel only", async () => {
  const slots = [slot("10:00"), slot("12:00", "AVAILABLE", day, "CONTENT"), slot("14:00"), slot("18:30", "OCCUPIED"), slot("21:00")];
  api.occurrencesByChannels.mockResolvedValue({ c1: slots, c2: [slot("10:00"), slot("18:30"), slot("21:00")] });
  show();
  await screen.findByRole("button", { name: "21:00" });
  expect(chips()).toEqual(["10:00", "21:00", "Own time"]);
});

it("does not offer a time that has already passed today, and still takes one typed by hand", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-15T15:48:00.000Z") });
  const today = "2026-06-15", slots = ["10:00", "14:00", "18:30", "21:00"].map(time => slot(time, "AVAILABLE", today));
  api.occurrencesByChannels.mockResolvedValue({ c1: slots, c2: slots });
  show({ date: today });
  await screen.findByRole("button", { name: "18:30" });
  expect(chips()).toEqual(["18:30", "21:00", "Own time"]);
  fireEvent.click(screen.getByRole("button", { name: "18:30" }));
  fireEvent.click(screen.getByRole("button", { name: "Own time" }));
  // The chosen place is not repeated as a second pressed 18:30.
  expect(chips()).toEqual(["18:30", "21:00", "Own time"]);
  expect(screen.getByRole("button", { name: "18:30" })).toHaveAttribute("aria-pressed", "false");
  fireEvent.change(screen.getByLabelText("Own time"), { target: { value: "09:15" } });
  expect(times()).toBe("09:15,09:15");
  vi.useRealTimers();
});

it("offers and chooses no time until it is known which ones are taken", async () => {
  let answer!: (slots: object) => void;
  api.occurrencesByChannels.mockReturnValue(new Promise(resolve => { answer = resolve; }));
  show();
  expect(chips()).toEqual(["Own time"]);
  expect(screen.queryByLabelText("Own time")).toBeNull();
  expect(screen.getByRole("region", { name: "Time, UTC" })).toHaveTextContent("Checking which times are free");
  // A place sold without a post comes as taken, whoever asks.
  const slots = [slot("14:00"), slot("18:00", "OCCUPIED")];
  answer({ c1: slots, c2: slots });
  await vi.waitFor(() => expect(times()).toBe("14:00,14:00"));
  expect(chips()).toEqual(["14:00", "Own time"]);
});

it("says that the free times could not be checked and takes one typed by hand", async () => {
  api.occurrencesByChannels.mockRejectedValue(new Error("offline"));
  renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Steps timeTouchedRef={{ current: false }} /></QueryClientProvider>);
  await screen.findByText("Could not check the free times. Set your own time.");
  fireEvent.change(screen.getByLabelText("Own time"), { target: { value: "09:15" } });
  expect(times()).toBe("09:15,09:15");
});
