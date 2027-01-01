import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import { CalendarViews, type ViewProps } from "./calendar-views";
import { weekSpans } from "./calendar-spans";
import { calendarDays, combineCalendar, priceOf, type Event, type Slot } from "./calendar-data";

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

it("draws a VP on neighbouring days as one bar with one result",()=>{
  const open = vi.fn();
  show([vp(day,1,2),{...vp(next,2,2),time:"13:00"}],{open});
  const bar = card(/Partner/);
  expect(bar).toHaveAttribute("data-days","2");
  expect(bar).toHaveTextContent(/12:00 · 13:00Partner.*ВП 1–2\/2.*29,2 тыс\..*22 заявки.*5 подп\./);
  expect(pictures(bar)).toEqual(["/partner.jpg","/a.jpg"]);
  fireEvent.click(bar);
  fireEvent.click(card(/3 января, 13:00/));
  expect(open).toHaveBeenCalledWith([expect.objectContaining({id:next})]);
});

it("keeps a multi-day VP visible on each day of the mobile calendar",()=>{
  vi.stubGlobal("matchMedia", () => ({matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn()}));
  try {
    show([vp(day,1,2),vp(next,2,2)]);
    const cards = screen.getAllByRole("button",{name:/Partner/});
    expect(cards).toHaveLength(2);
    expect(cards[1]).toHaveTextContent("ВП 2/2");
  } finally { vi.unstubAllGlobals(); }
});

it("brings today into view in the mobile calendar",()=>{
  const scroll = vi.fn();
  vi.stubGlobal("matchMedia", () => ({matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn()}));
  const previous = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = scroll;
  try {
    show([]);
    expect(scroll).toHaveBeenCalledWith({block:"nearest"});
  } finally { HTMLElement.prototype.scrollIntoView = previous; vi.unstubAllGlobals(); }
});

it("draws a four-day VP as one bar and opens the chosen day from its list",()=>{
  const dates = [day,next,"2030-01-04","2030-01-05"], open = vi.fn();
  show([],{days:dates,data:combineCalendar(dates.map((d,i)=>vp(d,i+1,4)),[],"UTC"),open});
  const bar = card(/Partner/);
  expect(bar).toHaveAttribute("data-days","4");
  expect(bar).toHaveTextContent(/ВП 1–4\/4.*29,2 тыс\..*22 заявки.*5 подп\./);
  fireEvent.click(bar);
  fireEvent.click(card(/4 января/));
  expect(open).toHaveBeenCalledWith([expect.objectContaining({publicationId:dates[2]})]);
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

it("lays two VPs that share a day in rows of their own",()=>{
  const other = (d: string, i: number) => ({...vp(d,i,2),id:"o"+d,title:"Other",crossPromotionPlanId:"other",publicationId:"o"+d});
  const { spans, lanes } = weekSpans([[[[vp(day,1,2)]],[[other(day,1)]]],[[[vp(next,2,2)]],[[other(next,2)]]]]);
  expect(lanes).toBe(2);
  expect(spans.map(x=>[x.from,x.days,x.lane])).toEqual([[0,2,0],[0,2,1]]);
});

it("groups releases by VP on each workspace date, even across a UTC day boundary", () => {
  const first = { ...vp(day, 1, 2), scheduledAt: day + "T21:00:00Z", observedSubscribers: 0 };
  const second = { ...vp(day, 1, 2), id: "another-release", publicationId: "another-release",
    scheduledAt: day + "T21:30:00Z", channelId: "b", observedSubscribers: 0 };
  const last = { ...vp(next, 2, 2), scheduledAt: day + "T22:30:00Z", observedSubscribers: 0 };
  show([], { data: combineCalendar([first, second, last], [], "Europe/Kyiv") });
  expect(card(/Partner/)).toHaveTextContent(/23:00 · 23:30 · 00:30.*ВП 1–2\/2.*0 подп\./);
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

it("shows an ad on eight channels as one card with the whole price and few pictures",()=>{
  const ids = [..."abcdefgh"], channels = ids.map(id=>({id,title:id,photoUrl:`/${id}.jpg`}));
  const deal = ids.map(id=>ad(id,{dealAmount:uah("2000")}));
  const {unmount} = show(deal,{channels});
  expect(card(/Shop/)).toHaveTextContent(/8 кан\..*2.000.*\+5/);
  expect(card(/Shop/)).not.toHaveTextContent("(часть)");
  expect(pictures(card(/Shop/)).slice(-3)).toEqual(["/a.jpg","/b.jpg","/c.jpg"]);
  unmount();
  show(deal.slice(0,7),{channels});
  expect(card(/Shop/)).toHaveTextContent(/7 кан\..*1.750.*\(часть\)/);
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

it("shows the network and its partial coverage for a leads deal",()=>{
  const networks = [{id:"n",name:"News network",iconPresentation:{type:"image" as const,id:"i",url:"/network.jpg"},channels:[{id:"a"},{id:"b"},{id:"c"}]},
    {id:"system-all",name:"All",iconPresentation:null,channels:[{id:"a"},{id:"b"},{id:"c"},{id:"d"}]}];
  show([ad("a",{leadsDeal:true,dealChannelIds:["a","b"]}),ad("b",{leadsDeal:true,dealChannelIds:["a","b"]})],{networks});
  expect(card(/Shop/)).toHaveTextContent(/Залив.*News network.*2 из 3/);
  expect(card(/Shop/)).not.toHaveTextContent(/2 кан\./);
  expect(pictures(card(/Shop/))).toContain("/network.jpg");
});

it("uses the complete deal when only one of its channels is visible",()=>{
  const networks = [{id:"n",name:"News network",iconPresentation:null,channels:[{id:"a"},{id:"b"},{id:"c"}]}];
  show([ad("a",{leadsDeal:true,dealChannelIds:["a","b"]})],{channels:[channels[0]],allChannels:channels,networks});
  expect(card(/Shop/)).toHaveTextContent(/News network.*2 из 3/);
});

it("keeps deal composition when the first event has no dashboard placement",()=>{
  const networks = [{id:"n",name:"News network",iconPresentation:null,channels:[{id:"a"},{id:"b"},{id:"c"}]}];
  show([ad("a",{leadsDeal:true}),ad("b",{leadsDeal:true,dealChannelIds:["a","b"]})],{networks});
  expect(card(/Shop/)).toHaveTextContent(/News network.*2 из 3/);
});

it("shows an explicitly selected network for one channel of a leads deal",()=>{
  const networks = [{id:"n",name:"News network",iconPresentation:null,channels:[{id:"a"},{id:"b"},{id:"c"}]}];
  show([ad("a",{leadsDeal:true,dealChannelIds:["a"],dealNetworkAssignments:[{channelId:"a",networkId:"n"}]})],{networks});
  expect(card(/Shop/)).toHaveTextContent(/News network.*1 из 3/);
});

it("does not replace an unavailable explicit network with a guessed one",()=>{
  const networks = [{id:"other",name:"Other network",iconPresentation:null,channels:[{id:"a"},{id:"b"}]}];
  show([ad("a",{leadsDeal:true,dealChannelIds:["a","b"],dealNetworkAssignments:[{channelId:"a",networkId:"hidden"}]})],{networks});
  expect(card(/Shop/)).not.toHaveTextContent("Other network");
  expect(card(/Shop/)).toHaveTextContent(/Channel a.*Channel b/);
});

it("keeps network coverage when a deal channel is archived",()=>{
  const networks = [{id:"n",name:"News network",iconPresentation:null,channels:[{id:"a"},{id:"b"},{id:"c"}]}];
  show([ad("a",{leadsDeal:true,dealChannelIds:["a","b"]})],{channels:[channels[0]],allChannels:[channels[0]],networks});
  expect(card(/Shop/)).toHaveTextContent(/News network.*2 из 3/);
});

it("keeps long lists of independent channels compact",()=>{
  const many = Array.from({length:20},(_,i)=>({id:String(i),title:`Channel ${i}`}));
  show([ad("0",{leadsDeal:true,dealChannelIds:many.map(c=>c.id)})],{channels:[many[0]],allChannels:many});
  expect(card(/Shop/)).toHaveTextContent(/Channel 0.*Channel 1.*\+18/);
  expect(card(/Shop/)).not.toHaveTextContent("Channel 19");
});

it("does not infer network coverage when the complete composition is unavailable",()=>{
  const networks = [{id:"n",name:"News network",iconPresentation:null,channels:[{id:"a"},{id:"b"}]}];
  show([ad("a",{leadsDeal:true}),ad("b",{leadsDeal:true})],{networks});
  expect(card(/Shop/)).not.toHaveTextContent("News network");
  expect(card(/Shop/)).toHaveTextContent(/Channel a.*Channel b/);
});

it("keeps ambiguous and outside channels visible without assigning a network",()=>{
  const networks = ["n", "other"].map(id=>({id,name:id,iconPresentation:null,channels:[{id:"a"},{id:"b"},{id:id === "n" ? "c" : "d"}]}));
  show([ad("a",{leadsDeal:true}),ad("b",{leadsDeal:true})],{networks});
  expect(card(/Shop/)).toHaveTextContent(/Channel a.*Channel b/);
  expect(pictures(card(/Shop/))).toEqual(["/a.jpg","/b.jpg"]);
});

it("keeps channels outside the inferred network and never guesses an advertised channel",()=>{
  const networks = [{id:"n",name:"News network",iconPresentation:null,channels:[{id:"a"},{id:"b"}]}];
  show([ad("a",{leadsDeal:true,dealChannelIds:["a","b","c"]}),ad("b",{leadsDeal:true}),ad("c",{leadsDeal:true})],{networks});
  expect(card(/Shop/)).toHaveTextContent(/Залив.*News network.*Channel c/);
  expect(pictures(card(/Shop/))).toEqual(["/c.jpg"]);
});

it("shows the advertised channel with its picture on a leads deal",()=>{
  show([ad("a",{leadsDeal:true, advertisedChannels:[{title:"Advertised",photoUrl:"/advertised.jpg"}]})]);
  expect(card(/Shop/)).toHaveTextContent(/Рекламируем:.*Advertised/);
  expect(pictures(card(/Shop/))).toContain("/advertised.jpg");
});

it.each(["day", "threeMonths"] as const)("shows a leads deal in the %s channel list", period=>{
  show([ad("a",{leadsDeal:true,advertisedChannels:[{title:"Advertised",photoUrl:"/advertised.jpg"}]})],{period});
  expect(card(/Shop/)).toHaveTextContent(/Залив.*Advertised/);
  expect(pictures(card(/Shop/))).toContain("/advertised.jpg");
});

it("shows the details of a multi-channel leads deal once in the day list",()=>{
  show([ad("a",{leadsDeal:true,dealChannelIds:["a","b"]}),ad("b",{leadsDeal:true,dealChannelIds:["a","b"]})],{period:"day"});
  expect(screen.getAllByText("Залив")).toHaveLength(2);
  expect(screen.getAllByRole("button",{name:/Shop/})).toHaveLength(2);
});

it("shows the leads label in each day row and details on the first visible channel",()=>{
  const many = Array.from({length:13},(_,i)=>({id:String(i),title:`Channel ${i}`}));
  const first = ad("12",{leadsDeal:true,dealChannelIds:["0","12"]});
  const second = ad("0",{leadsDeal:true,dealChannelIds:["0","12"]});
  show([first,second],{period:"day",channels:many,allChannels:many});
  expect(screen.getAllByText("Залив")).toHaveLength(1);
  expect(card(/Shop/)).toHaveTextContent("Channel 12");
});

it("keeps an empty slot to one short line, past or free",()=>{
  const {unmount} = show([],{},[slot("AVAILABLE"),slot("AVAILABLE",{channelId:"b"}),slot("OCCUPIED",{channelId:"c"})]);
  expect(card(/14:10/)).toHaveTextContent(/^14:10 Свободно 2$/);
  unmount();
  show([],{now:Date.parse(next)},[slot("AVAILABLE"),slot("OCCUPIED",{channelId:"b"})]);
  expect(card(/14:10.*Занято 1/)).toBeDisabled();
  expect(card(/14:10/)).toHaveTextContent(/^14:10 Не занято$/);
});

it("leaves a free ad without a schedule out of the month total and calls it free",()=>{
  const sale = {id:"c",saleId:"gift",status:"RESERVED" as const,agreedPrice:"70",currency:"USD",saleAgreedAmount:"70",settlementCurrency:"USD",financeSkipped:true};
  const price = priceOf(sale);
  const gift = {id:"c",channelId:"c",adSaleId:"gift",title:"Gift",scheduledAt:day+"T12:00:00Z",publishedAt:null} as never;
  const data = combineCalendar([ad("a",{dealAmount:uah("1000"),placementAmount:uah("1000")})],
    [{placements:[gift],carriedTops:[],adSlotsByChannel:{},publications:[]}],"UTC",new Map([["c","FREE" as const]]),"overview",new Set(),false,
    Date.parse(day),new Map(price ? [["c",price] as const] : []));
  show([],{period:"month",days:calendarDays("month",day),data});
  expect(card(/Gift/)).toHaveTextContent("бесплатно");
  const total = screen.getByText(/Реклама этого месяца/);
  expect(total).toHaveTextContent(/1.000/);
  expect(total).not.toHaveTextContent(/USD|\$|70/);
});
