import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import { CalendarScreen } from "./calendar-screen";

vi.mock("@/providers/toast-provider",()=>({useAppToast:()=>({pushToast:vi.fn()})}));
vi.mock("@/hooks/use-auth",()=>({useAuth:()=>({workspace:{id:"w",timezone:"UTC",access:{isOwner:true,permissionKeys:[]}}})}));
vi.mock("@/components/layout/page-tab-head",()=>({ PageTabHead:()=>null }));
vi.mock("../publication-calendar-event-editor",()=>({PublicationCalendarEventEditor:()=>null}));
vi.mock("@/lib/api",()=>({
  telegramChannelNetworksApi:{listOptions:async()=>[]},
  telegramChannelsApi:{select:async()=>[{id:"a",title:"One",isActive:true},{id:"b",title:"Two",isActive:true}]},
  telegramPublicationSchedulesApi:{
    list:async()=>[], calendar:async()=>({events:[]}), dashboardCalendar:async()=>({adSlotsByChannel:{},placements:[],carriedTops:[],publications:[
      {id:"p",channelId:"a",kind:"CONTENT",title:"News",at:new Date().toISOString(),status:"PUBLISHED"},
      {id:"ad",channelId:"a",kind:"AD",title:"Shop",at:new Date().toISOString(),status:"PUBLISHED"},
    ]}),
  },
}));

it("defaults to three weeks without publication tabs, filters channels without losing the selection on period changes and clears it",async()=>{
  render(<QueryClientProvider client={new QueryClient()}><CalendarScreen/></QueryClientProvider>);
  expect(screen.getByRole("button",{name:"View period"})).toHaveTextContent("3 weeks");
  expect(screen.queryByText("AI posts")).toBeNull();
  expect(screen.queryByText("Posts")).toBeNull();
  expect(await screen.findByText("Shop")).toBeVisible();
  expect(screen.queryByText("News")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Two"}));
  expect(screen.queryByText("Shop")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"View period"}));
  fireEvent.click(screen.getByText("Month"));
  expect(screen.getByRole("button",{name:"Two"})).toHaveAttribute("aria-pressed","true");
  fireEvent.click(screen.getByText("Show all"));
  expect(await screen.findByText("Shop")).toBeVisible();
});

it("hands the exact channel and instant to creation",async()=>{
  const {telegramPublicationSchedulesApi: api}=await import("@/lib/api");
  const at=new Date();
  at.setUTCHours(23,59,0,0);
  const slot={slotId:"s",title:"Evening",time:"23:59",scheduledAt:at.toISOString(),kind:"AD" as const,timezone:"UTC",state:"AVAILABLE" as const};
  const read=vi.spyOn(api,"dashboardCalendar").mockResolvedValue({
    adSlotsByChannel:{a:[slot],b:[slot]},placements:[],carriedTops:[],publications:[],
  });
  const {unmount}=render(<QueryClientProvider client={new QueryClient()}><CalendarScreen/></QueryClientProvider>);
  try {
    fireEvent.click(await screen.findByText("free 2"));
    expect(screen.getByText(/^Grey time is free/)).toBeVisible();
    fireEvent.click(within(screen.getByRole("dialog")).getAllByText("23:59")[1]);
    const url=new URL(screen.getByText("Sell an ad").closest("a")!.href);
    expect(url.searchParams.get("create-channel")).toBe("b");
    expect(url.searchParams.get("create-at")).toBe(at.toISOString());
    // A post opens the editor of the chosen channel, not of the last used one.
    const post=new URL(screen.getByText("my own, not an ad").closest("a")!.href);
    expect(post.searchParams.get("channelId") ?? post.pathname).toContain("b");
    expect(screen.getByRole("heading",{name:/^Today, .*, 23:59$/})).toBeVisible();
  } finally {unmount(); read.mockRestore();}
});

it("does not call grey time free on a day whose slots are all occupied",async()=>{
  const {telegramPublicationSchedulesApi: api}=await import("@/lib/api");
  const at=new Date();
  at.setUTCHours(23,59,0,0);
  const read=vi.spyOn(api,"dashboardCalendar").mockResolvedValue({placements:[],carriedTops:[],publications:[],adSlotsByChannel:{a:[
    {slotId:"s",title:"Evening",time:"23:59",scheduledAt:at.toISOString(),kind:"AD",timezone:"UTC",state:"OCCUPIED"}]}});
  const {unmount}=render(<QueryClientProvider client={new QueryClient()}><CalendarScreen/></QueryClientProvider>);
  try {
    const slot=await screen.findByRole("button",{name:/23:59.*Occupied 1/});
    const today=screen.getAllByRole("region").find(day=>day.dataset.current==="true")!;
    expect(slot).toBeDisabled();
    fireEvent.click(within(today).getAllByRole("button")[0]);
    expect(screen.getByRole("button",{name:"23:59 · Occupied"})).toBeDisabled();
    expect(screen.queryByText(/^Grey time is free/)).toBeNull();
  } finally {unmount(); read.mockRestore();}
});

it("does not call grey time free on a day with only slots under a running ad",async()=>{
  vi.useFakeTimers({toFake:["Date"],now:new Date("2026-12-24T12:00:00Z")});
  const {telegramPublicationSchedulesApi: api}=await import("@/lib/api");
  const read=vi.spyOn(api,"dashboardCalendar").mockResolvedValue({publications:[],carriedTops:[],placements:[
    {id:"ad",channelId:"a",adSaleId:"s",title:"Shop",paid:true,hasPost:true,scheduledAt:"2026-12-24T17:30:00.000Z",publishedAt:null,topMinutes:120,feedHours:24,
      permanent:false,plannedDeleteAt:null,deletedAt:null,actualTopMinutes:null,projectedTopMinutes:null,violation:null,reason:null}],adSlotsByChannel:{a:[
    {slotId:"s",title:"Evening",time:"18:00",scheduledAt:"2026-12-24T18:00:00.000Z",kind:"AD",timezone:"UTC",state:"AVAILABLE"}]}});
  const {unmount}=render(<QueryClientProvider client={new QueryClient()}><CalendarScreen/></QueryClientProvider>);
  try {
    await screen.findByRole("button",{name:/18:00.*On top 1/});
    fireEvent.click(within(screen.getByRole("region",{name:"24 December"})).getAllByRole("button")[0]);
    expect(screen.getByRole("button",{name:"18:00 top"})).toBeEnabled();
    expect(screen.queryByText(/^Grey time is free/)).toBeNull();
  } finally {unmount(); read.mockRestore(); vi.useRealTimers();}
});

it("hands the day of \"Add on\" to creation, with the channel and time still to choose",async()=>{
  vi.useFakeTimers({toFake:["Date"],now:new Date("2026-12-24T12:00:00Z")});
  const {unmount}=render(<QueryClientProvider client={new QueryClient()}><CalendarScreen/></QueryClientProvider>);
  try {
    const saturday=await screen.findByRole("region",{name:"26 December"});
    fireEvent.click(await within(saturday).findByRole("button",{name:/^Sat 26/}));
    fireEvent.click(screen.getByRole("button",{name:"Add on 26 December"}));
    expect(screen.getByText("Sell an ad").closest("a")).toHaveAttribute("href","/ad-sales/sales?create-new=sale&create-day=2026-12-26");
    expect(screen.getByText("Plan a VP").closest("a")!.getAttribute("href")).toContain("create-day=2026-12-26");
  } finally {unmount(); vi.useRealTimers();}
});

it("keeps the VP visible with one editor action when a dashboard batch fails",async()=>{
  const {telegramPublicationSchedulesApi: api}=await import("@/lib/api");
  const at=new Date().toISOString();
  const schedule={id:"plan",assignedChannelsCount:2,assignedChannelIds:["a","b"]};
  const vp={id:"vp",kind:"VP",title:"Exchange",scheduledAt:at,channelId:"a",publicationId:"pub",
    crossPromotionPlanId:"vp",deliveries:["a","b"].map(channelId=>({channelId,scheduledAt:at}))};
  const list=vi.spyOn(api,"list").mockResolvedValue([schedule] as Awaited<ReturnType<typeof api.list>>);
  const calendar=vi.spyOn(api,"calendar").mockResolvedValue({events:[vp]} as Awaited<ReturnType<typeof api.calendar>>);
  const read=vi.spyOn(api,"dashboardCalendar").mockRejectedValue(new Error("Shorten the range"));
  const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
  const {unmount}=render(<QueryClientProvider client={client}><CalendarScreen/></QueryClientProvider>);
  try {
    expect(await screen.findByText("Some calendar data is unavailable")).toBeVisible();
    expect(screen.queryByText("No posts")).toBeNull();
    fireEvent.click(await screen.findByText("Exchange"));
    expect(screen.getByText(/One, Two/)).toBeVisible();
    expect(screen.getByText("Open VP")).toBeVisible();
    expect(screen.queryByText("Open post")).toBeNull();
  } finally {unmount(); list.mockRestore();calendar.mockRestore();read.mockRestore();}
});

it("returns to today after paging a week forward and back",async()=>{
  vi.useFakeTimers({toFake:["Date"]});
  vi.setSystemTime(new Date("2026-12-24T12:00:00Z"));
  const {unmount}=render(<QueryClientProvider client={new QueryClient()}><CalendarScreen/></QueryClientProvider>);
  try {
    fireEvent.click(await screen.findByRole("button",{name:"Next period"}));
    fireEvent.click(screen.getByRole("button",{name:"Previous period"}));
    fireEvent.click(screen.getByRole("button",{name:"View period"}));
    fireEvent.click(screen.getByText("Day"));
    expect(screen.getByText(/^Thu,? 24 December$/)).toBeVisible();
  } finally {unmount(); vi.useRealTimers();}
});

/** Late on Thursday 24 December; an ad goes out at 23:59. */
async function lateEvening(run:(later:(ms:number)=>void)=>Promise<void>|void){
  const {telegramPublicationSchedulesApi: api}=await import("@/lib/api");
  const read=vi.spyOn(api,"dashboardCalendar").mockResolvedValue({adSlotsByChannel:{},placements:[],carriedTops:[],publications:[
    {id:"late",managedPostId:null,channelId:"a",kind:"AD",title:"Late ad",at:"2026-12-24T23:59:00.000Z",status:"SCHEDULED"},
  ]});
  vi.useFakeTimers({shouldAdvanceTime:true,now:new Date("2026-12-24T23:58:30Z")});
  const {unmount}=render(<QueryClientProvider client={new QueryClient()}><CalendarScreen/></QueryClientProvider>);
  try {await run(ms=>act(()=>{vi.advanceTimersByTime(ms);}));} finally {unmount(); vi.useRealTimers(); read.mockRestore();}
}

it("moves an open week on with the clock: a publication becomes past, after midnight today is the next day",()=>lateEvening(async later=>{
  const row=()=>screen.getByText("Late ad").closest("button");
  await screen.findByText("Late ad");
  expect(row()).toHaveAttribute("data-past","false");
  later(35_000);
  expect(row()).toHaveAttribute("data-past","true");
  expect(screen.getByRole("region",{name:"24 December"})).toHaveAttribute("data-current","true");
  later(60_000);
  expect(screen.getByRole("region",{name:"24 December"})).toHaveAttribute("data-current","false");
  expect(screen.getByRole("region",{name:"25 December"})).toHaveAttribute("data-current","true");
}));

it("moves an open day on to the new today after midnight, but not a day chosen by hand",()=>lateEvening(async later=>{
  fireEvent.click(await screen.findByRole("button",{name:"View period"}));
  fireEvent.click(screen.getByText("Day"));
  expect(screen.getByText(/^Thu,? 24 December$/)).toBeVisible();
  later(95_000);
  expect(screen.getByText(/^Fri,? 25 December$/)).toBeVisible();
  expect(screen.queryByRole("button",{name:"Today"})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Previous period"}));
  later(86_400_000);
  expect(screen.getByText(/^Thu,? 24 December$/)).toBeVisible();
}));

it("does not tick in a hidden tab and catches up as soon as it is shown",()=>lateEvening(async later=>{
  await screen.findByText("Late ad");
  const hidden=vi.spyOn(document,"hidden","get").mockReturnValue(true);
  fireEvent(document,new Event("visibilitychange"));
  later(95_000);
  expect(screen.getByRole("region",{name:"24 December"})).toHaveAttribute("data-current","true");
  hidden.mockReturnValue(false);
  fireEvent(document,new Event("visibilitychange"));
  hidden.mockRestore();
  expect(screen.getByRole("region",{name:"25 December"})).toHaveAttribute("data-current","true");
}));

it("loads only the main plan initially, lets the user switch plans and exposes the schedule editor",async()=>{
  const {telegramPublicationSchedulesApi: api}=await import("@/lib/api");
  const now=new Date().toISOString();
  const plans=["Other","Main"].map((name,i)=>({id:name,name,slots:[],isDefault:!!i,assignedChannelsCount:1,
    assignedChannelIds:[i?"a":"b"],timezone:"UTC",createdAt:now,updatedAt:now,iconId:null,iconPresentation:i?{type:"unicode" as const,value:"🌿"}:null}));
  const list=vi.spyOn(api,"list").mockResolvedValue(plans);
  const read=vi.spyOn(api,"calendar");
  const {unmount}=render(<QueryClientProvider client={new QueryClient()}><CalendarScreen/></QueryClientProvider>);
  try {
    expect(await screen.findByText("Main")).toBeVisible();
    expect(screen.getByRole("button",{name:"Publication plan"})).toHaveTextContent("🌿");
    expect(read.mock.calls.map(([id])=>id)).toEqual(["Main"]);
    fireEvent.click(screen.getByRole("button",{name:"Publication plan"}));
    fireEvent.click(screen.getByText("Other"));
    expect(read.mock.calls.map(([id])=>id)).toEqual(["Main","Other"]);
    fireEvent.click(screen.getByRole("button",{name:"Schedules"}));
    expect(await screen.findByRole("button",{name:"New schedule"})).toBeVisible();
    expect(screen.getByRole("button",{name:"Edit Main"})).toBeVisible();
  } finally {unmount();list.mockRestore();read.mockRestore();}
});
