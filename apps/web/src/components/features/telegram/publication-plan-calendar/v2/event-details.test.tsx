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

function open(group: Event[]) {
  const move = vi.fn(), edit = vi.fn();
  const channels = [{id:"a",title:"One"},{id:"b",title:"Two"}];
  const view = render(<QueryClientProvider client={new QueryClient()}><EventDetails group={group} close={vi.fn()} edit={edit}
    p={{ now:0, ru:true, period:"week", today:day, day, days:[day], channels, data:new Map(), select:vi.fn(), showDay:vi.fn(), open:vi.fn(),
      add:vi.fn(), canMove:()=>true, move }}/></QueryClientProvider>);
  return { ...view, move, edit };
}

it("sums up one deal on two channels and moves each channel on its own", () => {
  const group = [ad("a",true,"100"),ad("b",false,"20")];
  const { move, edit } = open(group);
  expect(screen.getByText("Сегодня, 2 января, 18:00")).toBeVisible();
  expect(screen.getByText("не оплачено")).toBeVisible();
  expect(screen.getByText("One, Two")).toBeVisible();
  expect(screen.getByText("1/24, в топе до 19:00")).toBeVisible();
  expect(screen.getByText("Цена").nextSibling).toHaveTextContent(/120/);
  // Another service may publish the ad: a channel without a post is not reported as a problem.
  expect(screen.queryByText("Пост")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Перенести, Two"}));
  expect(move).toHaveBeenCalledWith(group[1],day);
  fireEvent.click(screen.getByRole("button",{name:"Открыть сделку"}));
  expect(edit).toHaveBeenCalledWith(group[0]);
});

it("names the format of every channel when one deal runs in different formats", () => {
  const long = ad("b",true,"20");
  open([ad("a",true,"100"),{ ...long, placement:{ ...long.placement!, topMinutes:120, feedHours:48 } }]);
  expect(screen.getByText("Формат").nextSibling).toHaveTextContent("One: 1/24, в топе до 19:00Two: 2/48, в топе до 20:00");
});

it("says the post is ready once every channel has it", () => {
  open([ad("a",true,"100"),ad("b",true,"20")]);
  expect(screen.getByText("Пост").nextSibling).toHaveTextContent("готов");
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
  expect(screen.getByText("30 мин/24, в топе до 18:30")).toBeVisible();
});

it("lists regular posts of a day, each with its own editor", () => {
  const post = (id: string, time: string): Event => ({ id, channelId:"a", title:"Note "+id, kind:"CONTENT", slotId:null, time, scheduledAt:at });
  open([post("p","09:00"),post("q","20:00")]);
  expect(screen.getByRole("link",{name:/Note q.*One · 20:00/})).toHaveAttribute("href","/telegram-posts/a/editor?postId=q");
});
