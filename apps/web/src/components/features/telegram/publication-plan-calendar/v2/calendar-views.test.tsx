import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CalendarViews } from "./calendar-views";
import { calendarDays } from "./calendar-data";

it("opens a simultaneous sale together, expands posts by time and opens a free place from the channel day", () => {
  const day = "2030-01-02";
  const event = { id:"x", kind:"AD" as const, scheduledAt:day+"T09:00:00Z", time:"09:00", title:"Example", adSaleId:"s", channelId:"a", slotId:null };
  const events = [event, {...event,id:"y",channelId:"b"}, {...event,id:"z",kind:"CONTENT" as const,title:"Article"}];
  const slot = { ...event, scheduledAt:day+"T13:00:00Z", slotId:"free", time:"13:00", top:false, state:"AVAILABLE" as const, timezone:"UTC" };
  const props = { now:Date.parse(day), days:calendarDays("week",day), day, today:day, ru:false, channels:[{id:"a",title:"A"},{id:"b",title:"B"}],
    data:new Map([[day,{ events, slots:[slot] }]]), select:vi.fn(), open:vi.fn(), showDay:vi.fn(), add:vi.fn(), canMove:()=>false, move:vi.fn() };
  const { rerender } = render(<CalendarViews {...props} period="week" />);
  fireEvent.click(screen.getByText("Example"));
  expect(props.open).toHaveBeenCalledWith(events.slice(0,2));
  expect(screen.getByText("Regular posts: 1")).toBeVisible();
  rerender(<CalendarViews {...props} period="week" kind="CONTENT" />);
  expect(screen.getByText("Article")).toBeVisible();
  expect(screen.queryByText("Example")).toBeNull();
  rerender(<CalendarViews {...props} period="day" />);
  fireEvent.click(screen.getByText("13:00"));
  expect(props.add).toHaveBeenCalledWith(day,slot);
});

it("groups all ten publishers in one movable VP tile without merging another publication", () => {
  const day = "2030-01-02";
  const channels = Array.from({length:10},(_,i)=>({id:String(i),title:"Channel "+i}));
  const siblings = channels.map(c=>({id:c.id,channelId:c.id,title:"Exchange",scheduledAt:day+"T09:00:00Z",
    time:"09:00",kind:"VP" as const,crossPromotionPlanId:"plan",publicationId:"first",slotId:null}));
  const events = [...siblings,{...siblings[0],id:"other",publicationId:"second"}];
  const open = vi.fn();
  render(<CalendarViews now={Date.parse(day)} period="week" days={[day]} day={day} today={day} ru={false} channels={channels}
    data={new Map([[day,{events,slots:[]}]])} select={vi.fn()} open={open} showDay={vi.fn()}
    add={vi.fn()} canMove={()=>true} move={vi.fn()}/>);
  expect(screen.getAllByText("Exchange")).toHaveLength(2);
  const tile = screen.getByRole("button",{name:/Exchange.*10 channels/});
  expect(tile).toHaveAttribute("draggable","true");
  fireEvent.click(tile);
  expect(open).toHaveBeenCalledWith(siblings);
});

it("mutes what is already out, never blames an ad for having no post and leaves regular posts out of the cells", () => {
  const day = "2030-01-02";
  const placement = { id:"late", channelId:"a", adSaleId:"s", title:"Late", paid:false, hasPost:false, scheduledAt:day+"T18:00:00Z",
    publishedAt:null, topMinutes:60, feedHours:24, permanent:false, plannedDeleteAt:null, deletedAt:null,
    actualTopMinutes:null, projectedTopMinutes:null, violation:null, reason:null };
  const event = (id: string, time: string, more: object) => ({ id, time, title:id, kind:"AD" as const, channelId:"a", slotId:null,
    scheduledAt:day+"T"+time+":00Z", ...more });
  const events = [event("Early","09:00",{payment:"PAID"}), event("Late","18:00",{payment:"UNPAID",placement}),
    event("Gift","19:00",{payment:"FREE"}), event("Leads","20:00",{payment:"PARTIALLY_PAID"}), event("Article","09:00",{kind:"CONTENT",conflict:true}), event("Note","09:00",{kind:"CONTENT"})];
  const props = { now:Date.parse(day+"T12:00:00Z"), days:[day], day, today:day, ru:true, channels:[{id:"a",title:"A"}],
    data:new Map([[day,{ events, slots:[] }]]), select:vi.fn(), open:vi.fn(), showDay:vi.fn(), add:vi.fn(), canMove:()=>false, move:vi.fn() };
  const { rerender } = render(<CalendarViews {...props} period="week"/>);
  const row = (name: RegExp) => screen.getByRole("button",{name});
  expect(row(/Early.*получено/)).toHaveAttribute("data-past","true");
  expect(row(/Late.*не оплачено/)).toHaveAttribute("data-past","false");
  expect(screen.queryByText("нет поста")).toBeNull();
  expect(row(/Gift.*бесплатно/)).toHaveAttribute("data-kind","AD");
  expect(row(/Early.*получено/)).toHaveAttribute("data-kind","AD");
  expect(row(/Leads.*получено частично/)).toHaveAttribute("data-kind","due");
  expect(row(/Обычные посты: 2/)).toHaveTextContent(/^09:00AОбычные посты: 2топ пересекается · A$/);
  rerender(<CalendarViews {...props} period="day"/>);
  expect(row(/^09:00 Early/)).toHaveAttribute("data-past","true");
  expect(row(/^18:00 Late/)).toHaveAttribute("data-kind","due");
  expect(row(/^2 января: 4$/)).toBeVisible();
});

it("shows every format of a deal that differs by channel", () => {
  const day = "2030-01-02", at = day+"T18:00:00Z";
  const ad = (channelId: string, topMinutes: number, feedHours: number) => ({ id:channelId, channelId, title:"Shop", kind:"AD" as const, adSaleId:"s",
    slotId:null, time:"18:00", scheduledAt:at, placement:{ id:channelId, channelId, adSaleId:"s", title:"Shop", paid:false, hasPost:true, scheduledAt:at,
      publishedAt:null, topMinutes, feedHours, permanent:false, plannedDeleteAt:null, deletedAt:null, actualTopMinutes:null, projectedTopMinutes:null, violation:null, reason:null } });
  render(<CalendarViews now={Date.parse(day)} period="week" days={[day]} day={day} today={day} ru={false} channels={[{id:"a",title:"A"},{id:"b",title:"B"}]}
    data={new Map([[day,{events:[ad("a",60,24),ad("b",120,48)],slots:[]}]])} select={vi.fn()} open={vi.fn()} showDay={vi.fn()}
    add={vi.fn()} canMove={()=>false} move={vi.fn()}/>);
  expect(screen.getByRole("button",{name:/Shop/})).toHaveTextContent("2 channels · 1/24, 2/48");
});
