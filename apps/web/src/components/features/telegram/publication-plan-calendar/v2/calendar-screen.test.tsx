import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import { CalendarScreen } from "./calendar-screen";

vi.mock("@/hooks/use-auth",()=>({useAuth:()=>({workspace:{id:"w",timezone:"UTC",access:{isOwner:true,permissionKeys:[]}}})}));
vi.mock("@/components/layout/page-tab-head",()=>({ PageTabHead:()=>null }));
vi.mock("../publication-calendar-event-editor",()=>({PublicationCalendarEventEditor:()=>null}));
vi.mock("@/lib/api",()=>({
  telegramChannelNetworksApi:{listOptions:async()=>[]},
  telegramChannelsApi:{select:async()=>[{id:"a",title:"One",isActive:true},{id:"b",title:"Two",isActive:true}]},
  telegramPublicationSchedulesApi:{
    list:async()=>[], calendar:async()=>({events:[]}), dashboardCalendar:async()=>({adSlotsByChannel:{},placements:[],carriedTops:[],publications:[
      {id:"p",channelId:"a",kind:"CONTENT",title:"News",at:new Date().toISOString(),status:"PUBLISHED"},
    ]}),
  },
}));

it("defaults to week, filters channels without losing the selection on period changes and clears it",async()=>{
  render(<QueryClientProvider client={new QueryClient()}><CalendarScreen/></QueryClientProvider>);
  expect(await screen.findByText("Regular posts: 1")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Two"}));
  expect(screen.queryByText("Regular posts: 1")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"View period"}));
  fireEvent.click(screen.getByText("Month"));
  expect(screen.getByRole("button",{name:"Two"})).toHaveAttribute("aria-pressed","true");
  fireEvent.click(screen.getByText("Show all"));
  expect(await screen.findByText("Regular posts: 1")).toBeVisible();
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
    fireEvent.click(screen.getAllByText("23:59")[1]);
    const url=new URL(screen.getByText("Sell an ad").closest("a")!.href);
    expect(url.searchParams.get("create-channel")).toBe("b");
    expect(url.searchParams.get("create-at")).toBe(at.toISOString());
    // A post opens the editor of the chosen channel, not of the last used one.
    const post=new URL(screen.getByText("my own, not an ad").closest("a")!.href);
    expect(post.searchParams.get("channelId") ?? post.pathname).toContain("b");
    expect(screen.getByRole("heading",{name:/^Today, .*, 23:59$/})).toBeVisible();
  } finally {unmount(); read.mockRestore();}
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
