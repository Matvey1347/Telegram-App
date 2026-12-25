import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { renderWithI18n } from "@/test/render-with-i18n";
import type { SalePlacementDraft } from "../../ad-sale-types";
import type { NewSale } from "./shared";
import { PlacementSettings } from "./placement-settings";
import { WhenStep } from "./when-step";

const api = vi.hoisted(() => ({ availability: vi.fn() }));
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), telegramAdSalesApi: api }));

vi.mock("../../../../telegram/telegram/post-under-top-notice", () => ({
  PostUnderTopNotice: ({ channelName, placement: item }: { channelName: string; placement: { time: string } }) => <p>{`${channelName} top check ${item.time}`}</p>,
}));

const day = "2099-06-15", products = [{ id: "p1", name: "1/24" }];
const placement = (channelId: string) => ({ key: `placement:${channelId}:${day}`, channelId, date: day, time: "12:00", timezone: "UTC", productId: "p1" }) as SalePlacementDraft;
const channels = [{ id: "c1", title: "City" }, { id: "c2", title: "News" }] as never;
const onEdit = vi.fn();
const times = () => screen.getByTestId("times").textContent;
const turn = () => fireEvent.click(screen.getByText("turn"));

function Steps({ timeTouchedRef }: { timeTouchedRef: { current: boolean } }) {
  const [step, setStep] = useState<"when" | "settings">("when");
  const [items, setItems] = useState([placement("c1"), placement("c2")]);
  const sale = { placements: items, setPlacements: setItems, placementDates: [day], effectiveChannelIds: ["c1", "c2"], commonFormats: products,
    productsByChannelId: { c1: products, c2: products }, networkPricing: { mode: "total" } } as unknown as NewSale;
  return <>
    <output data-testid="times">{items.map(item => item.time).join()}</output>
    <button onClick={() => setStep(step === "when" ? "settings" : "when")}>turn</button>
    {step === "when" ? <WhenStep sale={sale} channels={channels} timezone="UTC" timeTouchedRef={timeTouchedRef} onEdit={onEdit} />
      : <PlacementSettings sale={sale} channels={channels} prices={false} timeTouchedRef={timeTouchedRef} onEdit={onEdit} />}
  </>;
}

it("suggests a free time, but never over a time set for a single placement", async () => {
  api.availability.mockResolvedValue({ slots: ["c1", "c2"].map(channelId => ({ channelId, state: "AVAILABLE", scheduledAt: `${day}T18:00:00.000Z` })) });
  renderWithI18n(<QueryClientProvider client={new QueryClient()}><Steps timeTouchedRef={{ current: false }} /></QueryClientProvider>);
  await vi.waitFor(() => expect(times()).toBe("18:00,18:00"));
  expect(onEdit).not.toHaveBeenCalled();
  turn();
  fireEvent.change(screen.getByLabelText(`Time: City, ${day}`), { target: { value: "09:30" } });
  expect(onEdit).toHaveBeenCalled();
  turn();
  await screen.findByRole("button", { name: "18:00" });
  expect(times()).toBe("09:30,18:00");
  // Every placement is checked for an ordinary post in its hours on top.
  expect(screen.getByText("City top check 09:30")).toBeVisible();
  expect(screen.getByText("News top check 18:00")).toBeVisible();
});
