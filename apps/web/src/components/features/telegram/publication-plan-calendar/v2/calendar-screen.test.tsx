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
    list:async()=>[], dashboardCalendar:async()=>({adSlotsByChannel:{},placements:[],publications:[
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
    adSlotsByChannel:{a:[slot],b:[slot]},placements:[],publications:[],
  });
  const {unmount}=render(<QueryClientProvider client={new QueryClient()}><CalendarScreen/></QueryClientProvider>);
  try {
    fireEvent.click(await screen.findByText("free 2"));
    fireEvent.click(screen.getAllByText("23:59")[1]);
    const url=new URL(screen.getByText("Sell an ad").closest("a")!.href);
    expect(url.searchParams.get("create-channel")).toBe("b");
    expect(url.searchParams.get("create-at")).toBe(at.toISOString());
  } finally {unmount(); read.mockRestore();}
});
