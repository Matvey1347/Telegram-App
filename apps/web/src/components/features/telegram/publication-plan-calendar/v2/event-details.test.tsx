import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import { EventDetails } from "./event-details";
import type { Event } from "./calendar-data";

vi.mock("@/hooks/use-workspace-timezone",()=>({useWorkspaceTimezone:()=>"UTC"}));

const day = "2030-01-02", at = day+"T18:00:00Z";
const placement = (id: string, hasPost: boolean) => ({ id, channelId:id, adSaleId:"s", title:"Shop", paid:false, hasPost, scheduledAt:at,
  publishedAt:null, topMinutes:60, feedHours:24, permanent:false, plannedDeleteAt:null, deletedAt:null,
  actualTopMinutes:null, projectedTopMinutes:null, violation:null, reason:null });
const ad = (id: string, hasPost: boolean, amount: string): Event => ({ id, channelId:id, title:"Shop", kind:"AD", adSaleId:"s", slotId:null, time:"18:00",
  scheduledAt:at, payment:"UNPAID", placement:placement(id,hasPost), placementAmount:{currency:"USD",amount} });

function open(group: Event[], networks: NonNullable<Parameters<typeof EventDetails>[0]["p"]["networks"]> = []) {
  const move = vi.fn(), edit = vi.fn();
  const channels = [{id:"a",title:"One"},{id:"b",title:"Two"}];
  const view = render(<QueryClientProvider client={new QueryClient()}><EventDetails group={group} close={vi.fn()} edit={edit}
    p={{ now:0, ru:true, period:"week", today:day, day, days:[day], channels, data:new Map(), select:vi.fn(), showDay:vi.fn(), open:vi.fn(),
      add:vi.fn(), canMove:()=>true, move, networks }}/></QueryClientProvider>);
  return { ...view, move, edit };
}

it("shows the complete leads deal when only a later event has its composition", () => {
  const first = { ...ad("a",true,"0"), payment:"LEADS" as const };
  const second = { ...ad("b",true,"0"), payment:"LEADS" as const, dealChannelIds:["a","b"] };
  open([first,second]);
  expect(screen.getByText("Каналы сделки").nextSibling).toHaveTextContent(/One.*Two/);
});

it("sums up one deal on two channels and moves each channel on its own", () => {
  const group = [ad("a",true,"100"),ad("b",false,"20")];
  const { move, edit } = open(group);
  expect(screen.getByText("Сегодня, 2 января, 18:00")).toBeVisible();
  expect(screen.getByText("не оплачено")).toBeVisible();
  expect(screen.getByText("One, Two")).toBeVisible();
  expect(screen.getByText("Формат").nextSibling).toHaveTextContent("1/24");
  expect(screen.getByText("Формат").nextSibling).not.toHaveTextContent("в топе до");
  expect(screen.getByText("Цена").nextSibling).toHaveTextContent(/120/);
  // Another service may publish the ad: a channel without a post is not reported as a problem.
  expect(screen.queryByText("Пост")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Перенести, Two"}));
  expect(move).toHaveBeenCalledWith(group[1],day);
  fireEvent.click(screen.getByRole("button",{name:"Открыть сделку"}));
  expect(edit).toHaveBeenCalledWith(group[0]);
});

it("shows the client photo and matching network name in the details", () => {
  const group = [{...ad("a",true,"5"),avatarUrl:"/person.jpg"}, ad("b",true,"5")];
  const networks = [{id:"n",name:"Заливы",iconPresentation:{type:"image" as const,id:"i",url:"/network.jpg"},channels:[{id:"a"},{id:"b"}]}];
  const {container} = open(group,networks);
  expect(container.querySelector('img[src="/person.jpg"]')).toBeInTheDocument();
  expect(screen.getByText("Заливы")).toBeVisible();
  expect(container.querySelector('img[src="/network.jpg"]')).toBeInTheDocument();
  expect(screen.queryByText("One, Two")).toBeNull();
  expect(screen.queryByText("Каждый канал отдельно")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Показать каналы"}));
  expect(screen.getByRole("button",{name:"Перенести, One"})).toBeVisible();
});

it("names the format of every channel when one deal runs in different formats", () => {
  const long = ad("b",true,"20");
  open([ad("a",true,"100"),{ ...long, placement:{ ...long.placement!, topMinutes:120, feedHours:48 } }]);
  expect(screen.getByText("Формат").nextSibling).toHaveTextContent("One: 1/24Two: 2/48");
});

it("says the post is ready once every channel has it", () => {
  open([ad("a",true,"100"),ad("b",true,"20")]);
  expect(screen.getByText("Пост").nextSibling).toHaveTextContent("готов");
});

it("shows request payment, forecast and actual projected time on top for an ad", () => {
  const event = ad("a", true, "0");
  open([{ ...event, payment: "LEADS", placement: { ...event.placement!, expectedViews: 12500, projectedTopMinutes: 20, violation: true, reason: "TOP_SHORT" } }]);
  expect(screen.getByText("заявки не оплачены")).toBeVisible();
  expect(screen.getByText("Прогноз просмотров").nextSibling).toHaveTextContent("12 500");
  expect(screen.getByText("Формат").nextSibling).toHaveTextContent("1/24");
  expect(screen.getByText("Время в топе").nextSibling).toHaveTextContent("20 мин");
});

it("adds forecasts for all channels without treating missing forecasts as zero", () => {
  const a = ad("a",true,"5"), b = ad("b",true,"5");
  const {unmount} = open([{...a,placement:{...a.placement!,expectedViews:1200}}, {...b,placement:{...b.placement!,expectedViews:800}}]);
  expect(screen.getByText("Прогноз просмотров").nextSibling).toHaveTextContent("2 000");
  unmount();
  open([{...a,placement:{...a.placement!,expectedViews:1200}},b]);
  expect(screen.queryByText("Прогноз просмотров")).toBeNull();
});

it("marks a top estimate from scheduled posts as an estimate", () => {
  open([{ ...ad("a",true,"5"), scheduledTopMinutes:20 }]);
  expect(screen.getByText("Время в топе").nextSibling).toHaveTextContent("20 мин по расписанию");
});

it("marks the server projection as a forecast and limits it by planned deletion", () => {
  const event = ad("a",true,"5");
  open([{...event,placement:{...event.placement!,projectedTopMinutes:120,plannedDeleteAt:"2030-01-02T19:00:00Z"}}]);
  expect(screen.getByText("Время в топе").nextSibling).toHaveTextContent("1 ч по расписанию");
});

it("shows a planned upper bound when only a deletion time is known", () => {
  const event = ad("a",true,"5");
  open([{...event,placement:{...event.placement!,plannedDeleteAt:"2030-01-02T19:00:00Z"}}]);
  expect(screen.getByText("Время в топе").nextSibling).toHaveTextContent("не более 1 ч по плану");
});

it("shows each channel's top time when one deal has different next posts", () => {
  open([{...ad("a",true,"5"),scheduledTopMinutes:20},{...ad("b",true,"5"),scheduledTopMinutes:45}]);
  expect(screen.getByText("Время в топе").nextSibling).toHaveTextContent("One: 20 мин по расписаниюTwo: 45 мин по расписанию");
});

it("keeps the request payment type visible after a payment", () => {
  open([{ ...ad("a",true,"5"), payment:"PAID", leadsDeal:true }]);
  expect(screen.getByText("Оплата за заявки")).toBeVisible();
  expect(screen.getByText("получено")).toBeVisible();
});

it("hides a zero price and names the broken format", () => {
  open([{ ...ad("a",true,"0"), payment:"FREE", placement:{ ...placement("a",true), violation:true, reason:"TOP_SHORT", projectedTopMinutes:20 } }]);
  expect(screen.queryByText("Цена")).toBeNull();
  expect(screen.getByText("бесплатно")).toBeVisible();
  expect(screen.getByText("будет в топе 20 мин вместо 1 ч")).toBeVisible();
  expect(screen.getByRole("button",{name:"Перенести"})).toBeVisible();
});

it("speaks of a broken format as it is: ahead for a planned ad, past for one already out", () => {
  const broken = (over: Partial<NonNullable<Event["placement"]>>) => [{ ...ad("a",true,"5"), placement:{ ...placement("a",true), violation:true, reason:"TOP_SHORT" as const, ...over } }];
  const planned = open(broken({ projectedTopMinutes:10 }));
  expect(screen.getByText("будет в топе 10 мин вместо 1 ч")).toBeVisible();
  planned.unmount();
  open(broken({ publishedAt:at, actualTopMinutes:10 }));
  expect(screen.getByText("в топе 10 мин вместо 1 ч")).toBeVisible();
});

it("warns about an overlap only before the publication", () => {
  const ahead = open([{ ...ad("a",true,"5"), conflict:true }]);
  expect(screen.getByText("Топ пересекается")).toBeVisible();
  ahead.unmount();
  open([{ ...ad("a",true,"5"), conflict:true, scheduledAt:"1969-12-31T18:00:00Z" }]);
  expect(screen.queryByText("Топ пересекается")).toBeNull();
});

it("writes half an hour on top like the calendar tile does", () => {
  const short = ad("a",true,"5");
  open([{ ...short, placement:{ ...short.placement!, topMinutes:30 } }]);
  expect(screen.getByText("30 мин/24")).toBeVisible();
});

it("lists regular posts of a day, each with its own editor", () => {
  const post = (id: string, time: string): Event => ({ id, channelId:"a", title:"Note "+id, kind:"CONTENT", slotId:null, time, scheduledAt:at });
  open([post("p","09:00"),post("q","20:00")]);
  expect(screen.getByRole("link",{name:/Note q.*One · 20:00/})).toHaveAttribute("href","/telegram-posts/a/editor?postId=q");
});
