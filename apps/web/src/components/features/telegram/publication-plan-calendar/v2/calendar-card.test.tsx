import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import { CalendarViews, type ViewProps } from "./calendar-views";
import { calendarDays, combineCalendar, type Event, type Slot } from "./calendar-data";

const day = "2030-01-02", next = "2030-01-03";
const channels = ["a","b","c"].map(id=>({id,title:"Channel "+id,photoUrl:"/"+id+".jpg"}));
const uah = (amount: string) => ({amount,currency:"UAH"});
const ad = (id: string, more: Partial<Event> = {}): Event => ({id,channelId:id,kind:"AD",adSaleId:"s",title:"Shop",slotId:null,time:"10:10",
  scheduledAt:day+"T10:10:00Z",dealAmount:uah("500"),placementAmount:uah("250"),...more});
const vp = (d: string, index: number, count: number): Event => ({id:d,channelId:"a",kind:"VP",title:"Partner",crossPromotionPlanId:"plan",
  publicationId:d,slotId:null,time:"12:00",scheduledAt:d+"T12:00:00Z",crossPromotionDay:{index,count},avatarUrl:"/partner.jpg",
  observedViews:29200,observedRequests:22,observedSubscribers:5});
const slot = (state: Slot["state"], more: Partial<Slot> = {}): Slot => ({slotId:"s",kind:"AD",title:"",channelId:"a",time:"14:10",
  scheduledAt:day+"T14:10:00Z",state,timezone:"UTC",top:false,...more});
const show = (events: Event[], more: Partial<ViewProps> = {}, slots: Slot[] = []) => render(<CalendarViews period="week" ru now={Date.parse(day)}
  days={[day,next]} day={day} today={day} channels={channels} data={new Map([day,next].map(d=>[d,
    {events:events.filter(e=>e.scheduledAt.startsWith(d)),slots:d===day?slots:[]}]))}
  select={vi.fn()} open={vi.fn()} showDay={vi.fn()} add={vi.fn()} canMove={()=>false} move={vi.fn()} {...more}/>);
const card = (name: RegExp) => screen.getByRole("button",{name});
const pictures = (node: HTMLElement) => [...node.querySelectorAll("img")].map(i=>i.getAttribute("src"));

it("draws a four-day VP on each date with its day number and one shared result",()=>{
  const dates = [day, next, "2030-01-04", "2030-01-05"];
  const open = vi.fn();
  show([], {days:dates, data:combineCalendar(dates.map((d,i)=>vp(d,i+1,4)),[],"UTC"), open});
  const cards = screen.getAllByRole("button",{name:/Partner/});
  expect(cards).toHaveLength(4);
  cards.forEach((tile,i)=>{
    expect(tile).toHaveTextContent(`ВП ${i+1}/4`);
    expect(tile.closest("section")).toHaveAttribute("aria-label", `${i+2} января`);
  });
  expect(cards[0]).toHaveTextContent(/29,2 тыс\..*22 заявки.*5 подп\./);
  expect(cards[1]).not.toHaveTextContent(/заяв|подп|тыс/);
  fireEvent.click(cards[1]);
  expect(open).toHaveBeenCalledWith([expect.objectContaining({publicationId:next})]);
});

it("moves only the selected day of a four-day VP",()=>{
  const dates = [day, next, "2030-01-04", "2030-01-05"];
  const move = vi.fn();
  const events = dates.map((d,i)=>vp(d,i+1,4));
  show(events, {days:dates, data:new Map(dates.map((d,i)=>[d,{events:[events[i]],slots:[]}])) ,canMove:()=>true,move});
  const second = screen.getAllByRole("button",{name:/Partner/})[1];
  fireEvent.dragStart(second,{dataTransfer:{setData:vi.fn()}});
  fireEvent.dragOver(screen.getByRole("region",{name:"5 января"}));
  fireEvent.drop(screen.getByRole("region",{name:"5 января"}));
  expect(move).toHaveBeenCalledWith(events[1],dates[3]);
});

it("keeps apart the days of a VP with a gap and shows its result once",()=>{
  const far = "2030-01-05";
  show([],{days:calendarDays("week",day),data:combineCalendar([vp(day,1,2),vp(far,2,2)],[],"UTC")});
  const cards = screen.getAllByRole("button",{name:/Partner/});
  expect(cards).toHaveLength(2);
  expect(cards[0]).toHaveTextContent(/ВП 1\/2.*22 заявки/);
  expect(cards[1]).toHaveTextContent(/ВП 2\/2/);
  expect(cards[1]).not.toHaveTextContent(/заяв|подп|тыс/);
});

it("groups releases by VP on each workspace date, even across a UTC day boundary", () => {
  const first = { ...vp(day, 1, 2), scheduledAt: day + "T21:00:00Z", observedSubscribers: 0 };
  const second = { ...vp(day, 1, 2), id: "another-release", publicationId: "another-release",
    scheduledAt: day + "T21:30:00Z", channelId: "b", observedSubscribers: 0 };
  const last = { ...vp(next, 2, 2), scheduledAt: day + "T22:30:00Z", observedSubscribers: 0 };
  show([], { data: combineCalendar([first, second, last], [], "Europe/Kyiv") });
  const cards = screen.getAllByRole("button", {name:/Partner/});
  expect(cards[0]).toHaveTextContent(/23:00 · 23:30.*ВП 1\/2.*0 подп\./);
  expect(cards[1]).toHaveTextContent(/00:30.*ВП 2\/2/);
});

it("flags an overlap or a broken format only ahead",()=>{
  const placement = {violation:true} as NonNullable<Event["placement"]>;
  const events = [vp(day,1,1),{...vp(day,1,1),id:"twin",publicationId:"twin",crossPromotionPlanId:"twin"},ad("b",{placement})];
  const data = combineCalendar(events,[],"UTC");
  const {unmount} = show([],{data});
  expect(screen.getAllByRole("img",{name:/Топ пересекается|Формат нарушен/})).toHaveLength(3);
  expect(screen.getAllByRole("button",{name:/Partner/})[0]).toHaveAttribute("data-alert","true");
  unmount();
  show([],{data,now:Date.parse(next)});
  expect(screen.queryByRole("img",{name:/Топ пересекается|Формат нарушен/})).toBeNull();
  for (const tile of screen.getAllByRole("button",{name:/Partner|Shop/})) expect(tile).toHaveAttribute("data-alert","false");
});

it("writes nothing for a result that has not been observed and no day number for a single day",()=>{
  show([{...vp(day,1,1),observedViews:undefined,observedRequests:undefined,observedSubscribers:undefined}]);
  expect(card(/Partner/)).not.toHaveTextContent(/1\/1|тыс|заяв|подп/);
});

it("speaks English about the same numbers",()=>{
  show([vp(day,1,2)],{ru:false});
  expect(card(/Partner/)).toHaveTextContent(/VP 1\/2.*29\.2[kK].*22 requests.*5 subs/);
});

it("shows how many channels an ad takes and its price, marking a part of the deal",()=>{
  const {unmount} = show([ad("a"),ad("b")]);
  expect(card(/Shop/)).toHaveTextContent(/10:10Shop.*2 кан\./);
  expect(card(/Shop/)).toHaveTextContent(/500/);
  expect(card(/Shop/)).not.toHaveTextContent("(часть)");
  unmount();
  const part = show([ad("a",{dealAmount:uah("900")}),ad("b",{dealAmount:uah("900")})]);
  expect(card(/Shop/)).toHaveTextContent(/500.*\(часть\)/);
  part.unmount();
  show([ad("a")]);
  expect(card(/Shop/)).toHaveTextContent(/250/);
  expect(card(/Shop/)).not.toHaveTextContent(/кан\.|часть/);
});

it("replaces the channels with their network only when the set is exactly that network",()=>{
  const network = (ids: string[]) => [{id:"n",name:"News network",iconPresentation:{type:"image" as const,id:"i",url:"/network.jpg"},channels:ids.map(id=>({id}))}];
  const {unmount} = show([ad("a"),ad("b")],{networks:network(["b","a"])});
  expect(pictures(card(/Shop/))).toEqual(["/network.jpg"]);
  expect(card(/Shop/)).toHaveTextContent("News network");
  unmount();
  show([ad("a"),ad("b")],{networks:network(["a","b","c"])});
  expect(pictures(card(/Shop/))).toEqual(["/a.jpg","/b.jpg"]);
});

it("keeps an empty slot to one short line, past or free",()=>{
  const {unmount} = show([],{},[slot("AVAILABLE"),slot("AVAILABLE",{channelId:"b"}),slot("OCCUPIED",{channelId:"c"})]);
  expect(card(/14:10/)).toHaveTextContent(/^14:10 Свободно 2$/);
  unmount();
  show([],{now:Date.parse(next)},[slot("AVAILABLE"),slot("OCCUPIED",{channelId:"b"})]);
  expect(card(/14:10.*Занято 1/)).toBeDisabled();
  expect(card(/14:10/)).toHaveTextContent(/^14:10 Не занято$/);
});
