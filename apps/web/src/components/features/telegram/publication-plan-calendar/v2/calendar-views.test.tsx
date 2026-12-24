import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CalendarViews } from "./calendar-views";
import { calendarDays } from "./calendar-data";

it("opens a simultaneous sale together, expands posts by time and opens a free place from the channel day", () => {
  const day = "2030-01-02";
  const event = { id:"x", kind:"AD" as const, scheduledAt:day+"T09:00:00Z", time:"09:00", title:"Example", adSaleId:"s", channelId:"a", slotId:null };
  const events = [event, {...event,id:"y",channelId:"b"}, {...event,id:"z",kind:"CONTENT" as const,title:"Article"}];
  const slot = { ...event, scheduledAt:day+"T13:00:00Z", slotId:"free", time:"13:00", top:false, state:"AVAILABLE" as const, timezone:"UTC" };
  const props = { days:calendarDays("week",day), day, today:day, ru:false, channels:[{id:"a",title:"A"},{id:"b",title:"B"}],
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
