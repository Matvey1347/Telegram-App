import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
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

it("marks a deal whose format is broken on one of its channels", () => {
  const day = "2030-01-02", at = day+"T18:00:00Z";
  const ad = (channelId: string, violation: boolean) => ({ id:channelId, channelId, title:"Shop", kind:"AD" as const, adSaleId:"s",
    slotId:null, time:"18:00", scheduledAt:at, placement:{ id:channelId, channelId, adSaleId:"s", title:"Shop", paid:false, hasPost:true, scheduledAt:at,
      publishedAt:null, topMinutes:60, feedHours:24, permanent:false, plannedDeleteAt:null, deletedAt:null, actualTopMinutes:null, projectedTopMinutes:10,
      violation, reason:violation ? "TOP_SHORT" as const : null } });
  const view = (broken: boolean) => <CalendarViews now={Date.parse(day)} period="week" days={[day]} day={day} today={day} ru channels={[{id:"a",title:"A"},{id:"b",title:"B"}]}
    data={new Map([[day,{events:[ad("a",false),ad("b",broken)],slots:[]}]])} select={vi.fn()} open={vi.fn()} showDay={vi.fn()}
    add={vi.fn()} canMove={()=>false} move={vi.fn()}/>;
  const { rerender } = render(view(true));
  expect(screen.getByRole("button",{name:/Shop/})).toHaveTextContent("формат нарушен · 2 канала · 1/24");
  rerender(view(false));
  expect(screen.queryByText("формат нарушен")).toBeNull();
});

it.each(["week","threeWeeks","month"] as const)("shows slot availability and a continuous card per deal or VP in %s",period=>{
  const day="2030-01-02", next="2030-01-03";
  const event={id:"vp",kind:"VP" as const,title:"Partner",crossPromotionPlanId:"plan",publicationId:"p",
    channelId:"a",slotId:null,time:"10:00",scheduledAt:day+"T10:00:00Z"};
  const sale={...event,id:"sale",kind:"AD" as const,title:"Shop",adSaleId:"s",time:"12:00",scheduledAt:day+"T12:00:00Z"};
  const vp2={...event,id:"vp2",publicationId:"p2",scheduledAt:next+"T10:00:00Z"};
  const sale2={...sale,id:"sale2",scheduledAt:next+"T13:00:00Z",time:"13:00"};
  const slot={slotId:"slot",kind:"AD" as const,title:"",channelId:"a",time:"14:00",scheduledAt:day+"T14:00:00Z",
    state:"AVAILABLE" as const,timezone:"UTC",top:false};
  const open=vi.fn(),showDay=vi.fn();
  render(<CalendarViews period={period} now={Date.parse(day)} days={calendarDays(period,day)} day={day} today={day} ru={false}
    channels={[{id:"a",title:"A"},{id:"b",title:"B"}]} data={new Map([
      [day,{events:[event,{...event,id:"other",channelId:"b"},sale],slots:[slot,{...slot,channelId:"b",state:"OCCUPIED" as const}]}],
      [next,{events:[vp2,sale2],slots:[]}],
    ])} select={vi.fn()} open={open} showDay={showDay} add={vi.fn()} canMove={()=>true} move={vi.fn()}/>);
  expect(screen.getAllByRole("region")).toHaveLength(period==="week"?7:period==="month"?31:21);
  fireEvent.click(screen.getByRole("button",{name:/14:00.*Available 1.*Occupied 1/}));
  expect(showDay).toHaveBeenCalledWith(day);
  expect(screen.getAllByText("Shop")).toHaveLength(1);
  fireEvent.click(screen.getByText("Partner"));
  expect(screen.getByRole("button",{name:"Close"})).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:/3 January.*10:00/}));
  expect(open).toHaveBeenCalledWith([vp2]);
});

it("drops on the pointed day of a strip and on blank space in a scrolled, partial week",()=>{
  const day="2030-01-01"; // Tuesday, no Monday in the first week of this month
  const days=calendarDays("month",day);
  const ad={id:"sale",kind:"AD" as const,title:"Move me",adSaleId:"first",channelId:"a",slotId:null,time:"10:00",scheduledAt:day+"T10:00:00Z"};
  const move=vi.fn();
  render(<CalendarViews period="month" now={Date.parse(day)} days={days} day={day} today={day} ru={false}
    channels={[{id:"a",title:"A"}]} data={new Map(days.slice(0,4).map((d,i)=>[d,{slots:[],events:[i===0?ad:
      {...ad,id:d,title:"Three days",adSaleId:"other",scheduledAt:d+"T10:00:00Z"}]}]))}
    select={vi.fn()} open={vi.fn()} showDay={vi.fn()} add={vi.fn()} canMove={()=>true} move={move}/>);
  const strip=screen.getByText("Three days");
  const week=screen.getByRole("region",{name:"1 January"}).parentElement!;
  vi.spyOn(week,"getBoundingClientRect").mockReturnValue(new DOMRect(-100,0,980,240));
  const drop=(element:HTMLElement,clientX:number)=>{
    fireEvent.dragStart(screen.getByText("Move me").closest("button")!,{dataTransfer:{setData:vi.fn()}});
    for (const type of ["dragover","drop"]) fireEvent(element,new MouseEvent(type,{bubbles:true,cancelable:true,clientX}));
  };
  drop(strip,390); // Thursday, second day
  drop(strip,530); // Friday, third day
  drop(week,670);  // empty Saturday
  drop(week,0);    // Monday outside the range
  expect(move.mock.calls).toEqual([[ad,"2030-01-03"],[ad,"2030-01-04"],[ad,"2030-01-05"]]);
});

it("reports missing regular posts only with complete data and post visibility",()=>{
  const day="2030-01-02";
  const post={id:"p",channelId:"a",title:"News",kind:"CONTENT" as const,time:"09:00",slotId:null,scheduledAt:day+"T09:00:00Z"};
  const props={period:"week" as const,now:Date.parse(day),days:calendarDays("week",day),day,today:day,ru:false,
    channels:[{id:"a",title:"A"},{id:"b",title:"B"}],data:new Map([[day,{events:[post],slots:[]}]]),
    select:vi.fn(),open:vi.fn(),showDay:vi.fn(),add:vi.fn(),canMove:()=>false,move:vi.fn()};
  const {rerender}=render(<CalendarViews {...props} withPosts/>);
  expect(screen.getByText("missing in 1 channel")).toBeVisible();
  expect(screen.getAllByText("No posts")).toHaveLength(4);
  for (const flags of [{withPosts:false},{withPosts:true,partial:true},{withPosts:true,kind:"AD" as const}]) {
    rerender(<CalendarViews {...props} {...flags}/>);
    expect(screen.queryByText(/No posts|missing in/)).toBeNull();
  }
});

it("does not offer expired or anonymous slots, or merge unrelated bookings across a gap",()=>{
  const day="2030-01-02", later="2030-01-04";
  const event={id:"sale",kind:"AD" as const,title:"Shop",adSaleId:"first",channelId:"a",slotId:null,time:"10:00",scheduledAt:day+"T10:00:00Z"};
  const slot={slotId:"slot",kind:"AD" as const,title:"",channelId:"a",time:"11:00",scheduledAt:day+"T11:00:00Z",
    state:"AVAILABLE" as const,timezone:"UTC",top:false};
  render(<CalendarViews period="week" now={Date.parse(day+"T12:00:00Z")} days={calendarDays("week",day)} day={day} today={day} ru={false}
    channels={[{id:"a",title:"A"}]} data={new Map([
      [day,{events:[event,{...event,id:"other",adSaleId:"second"}],slots:[slot]}],
      [later,{events:[{...event,id:"later",scheduledAt:later+"T10:00:00Z"}],slots:[{...slot,state:"OCCUPIED" as const,scheduledAt:later+"T11:00:00Z"}]}],
    ])} select={vi.fn()} open={vi.fn()} showDay={vi.fn()} add={vi.fn()} canMove={()=>true} move={vi.fn()}/>);
  expect(screen.getAllByText("Shop")).toHaveLength(3);
  expect(screen.getByRole("button",{name:/11:00.*Time passed/})).toBeDisabled();
  expect(screen.getByRole("button",{name:/11:00.*Occupied 1/})).toBeDisabled();
});
