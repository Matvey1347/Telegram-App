import { expect, it } from "vitest";
import { calendarDays, requestRanges, combineCalendar, paymentOf, priceOf, canEstimateSchedule } from "./calendar-data";

it("only estimates from schedules when the owner can see every publication kind", () => {
  const access = {isOwner:true,roleId:null,roleVersion:1,featureIds:["adSales.sales","advertising","channels"],permissionKeys:[]};
  expect(canEstimateSchedule(access)).toBe(true);
  expect(canEstimateSchedule({...access,isOwner:false})).toBe(false);
  expect(canEstimateSchedule({...access,featureIds:["adSales.sales","channels"]})).toBe(false);
  expect(canEstimateSchedule({...access,permissionKeys:["advertising.editOwn"]})).toBe(false);
});

it("requests three calendar months across DST using consecutive workspace midnights", () => {
  const days = calendarDays("threeMonths", "2028-02-29");
  expect(days).toHaveLength(90);
  const ranges = requestRanges(days, "Europe/Warsaw");
  expect(ranges[0].from).toBe("2028-01-31T23:00:00.000Z");
  expect(ranges.at(-1)?.to).toBe("2028-04-30T22:00:00.000Z");
  expect(ranges.every((r,i) => (!i || ranges[i-1].to === r.from) &&
    Date.parse(r.to) - Date.parse(r.from) <= 62 * 86400000)).toBe(true);
});

it("keeps plan prices, counts an ad only once and blocks a free slot even under a post filter", () => {
  const at = "2030-01-01T22:30:00.000Z";
  const ad = { id:"ad", channelId:"a", title:"Example", kind:"AD" as const, adSaleId:"s", scheduledAt:at, slotId:null };
  const slot = { slotId:"1", title:"", kind:"AD" as const, scheduledAt:at, time:"22:30", timezone:"UTC", state:"AVAILABLE" as const };
  const data = combineCalendar([{ ...ad, placementAmount:{currency:"USD",amount:"4"} }], [{
    placements:[], carriedTops:[], adSlotsByChannel:{a:[slot], b:[slot]}, publications:[
      { ...ad, at, status:"SCHEDULED", managedPostId:"managed-ad" },
      { id:"p", channelId:"a", at, title:"Post", kind:"CONTENT", status:"SCHEDULED", managedPostId:"p" }
    ]}], "Asia/Tokyo");
  const day = data.get("2030-01-02")!;
  expect(day.events.map(e => e.id)).toEqual(["ad","p"]);
  expect(day.events[0].placementAmount?.amount).toBe("4");
  expect(day.events.every(e => e.conflict)).toBe(true);
  expect(day.slots.map(s => s.channelId)).toEqual(["b"]);
});

it("attaches sibling deliveries to their publication by managed ID, even after delivery lag", () => {
  const at="2030-01-02T18:00:00.000Z";
  const deliveries = ["a","b"].map(channelId=>({channelId,scheduledAt:at,managedPostId:"m"+channelId}));
  const plan = {id:"plan:pub:a:"+at,channelId:"a",title:"Exchange",scheduledAt:at,kind:"VP" as const,
    crossPromotionPlanId:"plan",publicationId:"pub",slotId:null,deliveries};
  const data = combineCalendar([plan], [{placements:[],carriedTops:[],adSlotsByChannel:{},publications:deliveries.map(d=>({
    channelId:d.channelId,id:d.managedPostId,managedPostId:d.managedPostId,
    title:"Other title",kind:"VP",status:"PUBLISHED",at:"2030-01-02T18:01:01.000Z",
  }))}],"UTC");
  expect(data.get("2030-01-02")?.events.map(e=>[e.channelId,e.crossPromotionPlanId,e.status])).toEqual([
    ["a","plan","PUBLISHED"], ["b","plan","PUBLISHED"],
  ]);
});

it("keeps the promotion id for a dashboard VP when its plan-calendar row is absent", () => {
  const at="2030-01-02T18:00:00Z";
  const publication={id:"post",channelId:"a",at,title:"VP",kind:"VP" as const,status:"PUBLISHED" as const,managedPostId:"post",
    promotion:{id:"plan:publication",partner:null,arrivals:null}};
  const data=combineCalendar([], [{placements:[],carriedTops:[],adSlotsByChannel:{},publications:[publication]}],"UTC");
  expect(data.get("2030-01-02")?.events[0].crossPromotionPlanId).toBe("plan");
  const folder=combineCalendar([], [{placements:[],carriedTops:[],adSlotsByChannel:{},publications:[{...publication,promotion:{...publication.promotion,id:"folder:post"}}]}],"UTC");
  expect(folder.get("2030-01-02")?.events[0].crossPromotionPlanId).toBeUndefined();
});

it("marks unpaid inventory without treating an absent payment status as paid", () => {
  const ad = {id:"a",title:"Sale",channelId:"a",kind:"AD" as const,slotId:null,scheduledAt:"2030-01-02T18:00:00Z"};
  const result = combineCalendar([ad,{...ad,id:"b"}],[],"UTC",new Map([["a","UNPAID"]]));
  expect(result.get("2030-01-02")?.events.map(e=>e.payment)).toEqual(["UNPAID",undefined]);
});

it("keeps the CRM partner photo on an ad when the plan has no avatar", () => {
  const at = "2030-01-02T18:00:00Z";
  const plan = {id:"ad",channelId:"a",title:"Dima",kind:"AD" as const,slotId:null,scheduledAt:at};
  const placement = {id:"ad",channelId:"a",adSaleId:"s",title:"Dima",paid:false,hasPost:true,scheduledAt:at,publishedAt:null,
    topMinutes:60,feedHours:24,permanent:false,plannedDeleteAt:null,deletedAt:null,actualTopMinutes:null,projectedTopMinutes:null,
    violation:null,reason:null,partner:{name:"Dima",username:null,photoUrl:"/crm/avatar"}};
  const result = combineCalendar([plan], [{placements:[placement],publications:[],carriedTops:[],adSlotsByChannel:{}}], "UTC");
  expect(result.get("2030-01-02")?.events[0].avatarUrl).toBe("/crm/avatar");
});

it("matches advertised channels to their placements without inventing one", () => {
  const at = "2030-01-02T18:00:00Z";
  const placement = {id:"ad",channelId:"a",adSaleId:"s",title:"Dima",paid:false,hasPost:true,scheduledAt:at,publishedAt:null,
    topMinutes:null,feedHours:null,permanent:false,plannedDeleteAt:null,deletedAt:null,actualTopMinutes:null,projectedTopMinutes:null,
    violation:null,reason:null};
  const events = combineCalendar([], [{placements:[placement,{...placement,id:"other"}],publications:[],carriedTops:[],adSlotsByChannel:{},
    advertisedChannels:[{title:"Advertised",photoUrl:"/advertised.jpg",placementIds:["ad"]}]}], "UTC").get("2030-01-02")!.events;
  expect(events.find(e=>e.id==="ad")?.advertisedChannels).toEqual([{title:"Advertised",photoUrl:"/advertised.jpg",channelId:undefined}]);
  expect(events.find(e=>e.id==="other")?.advertisedChannels).toBeUndefined();
});

it("keeps the complete deal composition on its visible placement", () => {
  const at = "2030-01-02T18:00:00Z";
  const placement = {id:"ad",channelId:"a",adSaleId:"s",title:"Dima",paid:false,hasPost:true,scheduledAt:at,publishedAt:null,
    topMinutes:null,feedHours:null,permanent:false,plannedDeleteAt:null,deletedAt:null,actualTopMinutes:null,projectedTopMinutes:null,
    violation:null,reason:null};
  const events = combineCalendar([], [{placements:[placement],publications:[],carriedTops:[],adSlotsByChannel:{},
    dealCompositions:[{adSaleId:"s",channelIds:["a","b"],networkAssignments:[{channelId:"a",networkId:"n"}]}]}], "UTC").get("2030-01-02")!.events;
  expect(events[0].dealChannelIds).toEqual(["a","b"]);
  expect(events[0].dealNetworkAssignments).toEqual([{channelId:"a",networkId:"n"}]);
});

it("uses the client name when a deal has no publication-plan event", () => {
  const at = "2030-01-02T18:00:00Z";
  const placement = {id:"ad",channelId:"a",adSaleId:"s",title:"Campaign title",paid:false,hasPost:true,scheduledAt:at,publishedAt:null,
    partner:{name:"Client name",username:null,photoUrl:null},topMinutes:null,feedHours:null,permanent:false,plannedDeleteAt:null,
    deletedAt:null,actualTopMinutes:null,projectedTopMinutes:null,violation:null,reason:null};
  const events = combineCalendar([], [{placements:[placement],publications:[],carriedTops:[],adSlotsByChannel:{}}], "UTC")
    .get("2030-01-02")!.events;
  expect(events[0].title).toBe("Client name");
});

it("estimates a planned ad's top time from the next scheduled post on its channel", () => {
  const at = "2030-01-02T18:00:00Z";
  const placement = {id:"ad",channelId:"a",adSaleId:"s",title:"Dima",paid:false,hasPost:true,scheduledAt:at,publishedAt:null,
    topMinutes:60,feedHours:24,permanent:false,plannedDeleteAt:null,deletedAt:null,actualTopMinutes:null,projectedTopMinutes:null,
    violation:null,reason:"UNSYNCED" as const};
  const publications = [
    {id:"other",channelId:"b",at:"2030-01-02T18:05:00Z",kind:"CONTENT" as const,status:"SCHEDULED" as const,title:"Other",managedPostId:"other"},
    {id:"next",channelId:"a",at:"2030-01-02T18:20:00Z",kind:"CONTENT" as const,status:"SCHEDULED" as const,title:"Next",managedPostId:"next"},
  ];
  const result = combineCalendar([], [{placements:[placement],publications,carriedTops:[],adSlotsByChannel:{}}], "UTC", undefined, "overview", undefined, true, Date.parse("2030-01-02T17:00:00Z"));
  expect(result.get("2030-01-02")?.events.find(e=>e.id==="ad")?.scheduledTopMinutes).toBe(20);
  const partial = combineCalendar([], [{placements:[placement],publications,carriedTops:[],adSlotsByChannel:{}}], "UTC", undefined, "overview", undefined, false);
  expect(partial.get("2030-01-02")?.events.find(e=>e.id==="ad")?.scheduledTopMinutes).toBeUndefined();
  const removed = {...placement,plannedDeleteAt:"2030-01-02T18:10:00Z"};
  const shorter = combineCalendar([], [{placements:[removed],publications,carriedTops:[],adSlotsByChannel:{}}], "UTC", undefined, "overview", undefined, true, Date.parse("2030-01-02T17:00:00Z"));
  expect(shorter.get("2030-01-02")?.events.find(e=>e.id==="ad")?.scheduledTopMinutes).toBe(10);
  const overdue = {...placement,reason:"UNPUBLISHED" as const};
  const notPublished = combineCalendar([], [{placements:[overdue],publications,carriedTops:[],adSlotsByChannel:{}}], "UTC", undefined, "overview", undefined, true);
  expect(notPublished.get("2030-01-02")?.events.find(e=>e.id==="ad")?.scheduledTopMinutes).toBeUndefined();
});

it("does not estimate a top from an overdue scheduled post", () => {
  const at = "2030-01-02T18:00:00Z";
  const placement = {id:"ad",channelId:"a",adSaleId:"s",title:"Dima",paid:false,hasPost:true,scheduledAt:at,publishedAt:null,
    topMinutes:60,feedHours:24,permanent:false,plannedDeleteAt:null,deletedAt:null,actualTopMinutes:null,projectedTopMinutes:null,
    violation:null,reason:null};
  const publications = [{id:"next",channelId:"a",at:"2030-01-02T18:20:00Z",kind:"CONTENT" as const,status:"SCHEDULED" as const,title:"Next",managedPostId:"next"}];
  const result = combineCalendar([], [{placements:[placement],publications,carriedTops:[],adSlotsByChannel:{}}], "UTC", undefined, "overview", undefined, true, Date.parse("2030-01-02T19:00:00Z"));
  expect(result.get("2030-01-02")?.events.find(e=>e.id==="ad")?.scheduledTopMinutes).toBeUndefined();
});

it("tells a free deal from one paid by join requests until money arrives", () => {
  const deal = {id:"a",saleId:"s",status:"SCHEDULED" as const,financeSkipped:true,paymentStatus:"UNPAID" as const,saleReceivedAmount:"0"};
  expect(paymentOf(deal)).toBe("FREE");
  expect(paymentOf({...deal,dealKind:"LEADS"})).toBe("LEADS");
  expect(paymentOf({...deal,dealKind:"LEADS",saleReceivedAmount:"5",paymentStatus:"PAID"})).toBe("PAID");
  expect(paymentOf({...deal,financeSkipped:false})).toBe("UNPAID");
});

it("closes an ordinary deal with its one recorded payment and keeps parts only for join requests", () => {
  const deal = {id:"a",saleId:"s",status:"SCHEDULED" as const,paymentStatus:"PARTIALLY_PAID" as const,saleReceivedAmount:"5"};
  expect(paymentOf(deal)).toBe("PAID");
  expect(paymentOf({...deal,dealKind:"LEADS"})).toBe("PARTIALLY_PAID");
});

it("retains passed and anonymous occupied slots, and keeps a delayed ad on its planned minute",()=>{
  const at="2030-01-02T10:00:00.000Z";
  const slot={slotId:"s",title:"",kind:"AD" as const,scheduledAt:at,time:"10:00",timezone:"UTC",state:"AVAILABLE" as const};
  const ad={id:"sale",channelId:"a",title:"Example",adSaleId:"s",scheduledAt:at,publishedAt:"2030-01-02T10:04:00.000Z",
    paid:false,hasPost:true,topMinutes:60,feedHours:24,permanent:false,plannedDeleteAt:null,deletedAt:null,
    actualTopMinutes:null,projectedTopMinutes:null,violation:null,reason:null};
  const result=combineCalendar([], [{placements:[ad],publications:[],carriedTops:[],adSlotsByChannel:{
    a:[slot],b:[{...slot,state:"PAST"}],c:[{...slot,state:"OCCUPIED"}],
  }}],"UTC",undefined,"overview").get("2030-01-02")!;
  expect(result.events.map(e=>e.time)).toEqual(["10:00"]);
  expect(result.slots.map(s=>[s.channelId,s.state])).toEqual([["b","PAST"],["c","OCCUPIED"]]);
});

it("prices an ad the plan calendar did not return from its availability, keeping the plan's own price",()=>{
  const at = "2030-01-01T12:00:00.000Z";
  const placement = (id: string) => ({ id, channelId:"a", adSaleId:"s", title:"Shop", scheduledAt:at, publishedAt:null }) as never;
  const sale = { id:"missing", saleId:"s", status:"RESERVED" as const, agreedPrice:"40", currency:"USD", saleAgreedAmount:"100", settlementCurrency:"USD" };
  expect(priceOf(sale)).toEqual({ placementAmount:{amount:"40",currency:"USD"}, dealAmount:{amount:"100",currency:"USD"} });
  // A converted price cannot be compared with a deal kept in its own currency.
  expect(priceOf({...sale,displayAgreedPrice:{amount:"160",currency:"PLN"}})).toEqual({ placementAmount:{amount:"160",currency:"PLN"} });
  expect(priceOf({...sale,agreedPrice:undefined})).toBeUndefined();
  // A free deal stays free, and a zero must not join the month total as a currency of its own.
  expect(priceOf({...sale,financeSkipped:true})).toBeUndefined();
  expect(priceOf({...sale,agreedPrice:"0"})).toBeUndefined();
  const known = { id:"known", channelId:"b", title:"Shop", kind:"AD" as const, adSaleId:"s", scheduledAt:at, slotId:null, placementAmount:{amount:"60",currency:"USD"} };
  const prices = new Map([["missing",priceOf(sale)!],["known",priceOf(sale)!]]);
  const events = combineCalendar([known],[{placements:[placement("missing")],carriedTops:[],adSlotsByChannel:{},publications:[]}],"UTC",
    new Map(),"overview",new Set(),false,Date.parse(at),prices).get("2030-01-01")!.events;
  expect(events.find(e=>e.id==="missing")?.placementAmount?.amount).toBe("40");
  expect(events.find(e=>e.id==="known")?.placementAmount?.amount).toBe("60");
});
