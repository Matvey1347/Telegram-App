import "@/components/ui/v2/dialog-test";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { telegramAdSalesApi, telegramPublicationSchedulesApi as api } from "@/lib/api";
import { crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { invalidateTelegramAdSalesDerivedQueries } from "@/lib/features/growth/telegram-ad-sales-query";
import type { DashboardAdPlacement } from "@telegram-system/shared";
import { MoveDialog } from "./move-dialog";

const access=vi.hoisted(()=>({current:{isOwner:true,permissionKeys:[] as string[]}}));
vi.mock("@/hooks/use-auth",()=>({useAuth:()=>({workspace:{id:"w",access:access.current}})}));
vi.mock("@/lib/features/growth/cross-promotion-plans-api",()=>({
  crossPromotionPlansApi:{movePublicationTimes:vi.fn()},crossPromotionPlanKeys:{all:["vp"]},
}));
vi.mock("@/lib/features/growth/telegram-ad-sales-query",()=>({
  invalidateTelegramAdSaleReads:vi.fn(),invalidateTelegramAdSalesDerivedQueries:vi.fn(),telegramAdSalesKeys:{detail:()=>["sale"]},
}));
vi.mock("@/lib/api",()=>({telegramAdSalesApi:{
  updatePlacement:vi.fn(),getSale:vi.fn().mockResolvedValue({placements:[{id:"ad",telegramChannelId:"a",
    scheduledAt:"2099-01-02T11:00:00.000Z",status:"RESERVED",updatedAt:"original"}]}),
},telegramPublicationSchedulesApi:{occurrences:vi.fn().mockResolvedValue([]),occurrencesByChannels:vi.fn(),dashboardCalendar:vi.fn().mockResolvedValue({
  placements:[],adSlotsByChannel:{},publications:[{
    channelId:"b",kind:"CONTENT",id:"busy",at:"2099-01-03T11:00:00.000Z",title:"Other",status:"SCHEDULED",
  }],
})}}));

it("checks hidden sibling channels, waits for confirmation, locks while pending and explains partial refusal", async ()=>{
  const from = "2099-01-02T11:00:00.000Z", next = "2099-01-03";
  const channels = [{id:"a",title:"First"},{id:"b",title:"Second"},{id:"c",title:"Later"}];
  const deliveries = channels.map(c=>({channelId:c.id,scheduledAt:c.id==="c"?from.replace("11:","12:"):from}));
  const move = vi.mocked(crossPromotionPlansApi.movePublicationTimes);
  let reject!: (e:unknown)=>void;
  move.mockImplementationOnce(()=>new Promise((_,fail)=>{reject=fail;}));
  const done=vi.fn(), close=vi.fn();
  const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
  render(<QueryClientProvider client={client}><MoveDialog initial={next} zone="UTC" close={close} done={done}
    p={{now:0,ru:false,period:"week",today:"2099-01-02",days:[next],day:next,channels:channels.slice(0,1),allChannels:channels,
      data:new Map(),open:vi.fn(),add:vi.fn(),move:vi.fn(),select:vi.fn(),showDay:vi.fn(),canMove:()=>true}}
    event={{kind:"VP",title:"Exchange",slotId:null,id:"plan:pub:a:"+from,channelId:"a",time:"11:00",
      scheduledAt:from,crossPromotionPlanId:"plan",publicationId:"pub",deliveries}}/></QueryClientProvider>);
  expect(await screen.findByText(/Overlaps another publication.*Second/)).toBeVisible();
  expect(api.dashboardCalendar).toHaveBeenCalledWith(["a","b"],expect.anything());
  expect(move).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:/Move to/}));
  await waitFor(()=>expect(move).toHaveBeenCalledTimes(1));
  expect(screen.getByText("Cancel")).toBeDisabled();
  fireEvent.keyDown(screen.getByRole("dialog"),{key:"Escape"});
  expect(close).not.toHaveBeenCalled();
  const message = "Telegram did not move the post in 1 of 2 channels.";
  reject({isAxiosError:true,response:{status:409,data:{
    statusCode:409,code:"ConflictException",error:"ConflictException",message,correlationId:null,
    details:{channels:[
      {telegramChannelId:"a",managedPostId:"one",state:"MOVED"},
      {telegramChannelId:"b",managedPostId:"two",state:"REFUSED"},
    ]},
  }}});
  expect(await screen.findByText(message)).toBeVisible();
  expect(screen.getByText(/First.*moved/i)).toBeVisible();
  expect(await screen.findByText(/Second.*refused/i)).toBeVisible();
  expect(screen.getByText("Cancel")).toBeEnabled();
  expect(done).not.toHaveBeenCalled();
  expect(invalidateTelegramAdSalesDerivedQueries).toHaveBeenCalledWith(client,expect.objectContaining({channelIds:["a","b"]}));
});

it("resolves dashboard-only placement versions and refreshes recognition and analytics", async ()=>{
  const client = new QueryClient();
  const done=vi.fn();
  render(<QueryClientProvider client={client}><MoveDialog initial="2099-01-03" zone="UTC" close={vi.fn()} done={done}
    p={{now:0,ru:false,period:"week",today:"2099-01-02",days:[],day:"2099-01-03",channels:[{id:"a",title:"First"}],
      data:new Map(),open:vi.fn(),add:vi.fn(),move:vi.fn(),select:vi.fn(),showDay:vi.fn(),canMove:()=>true}}
    event={{kind:"AD",title:"Ad",slotId:null,id:"ad",adSaleId:"sale",channelId:"a",time:"11:00",
      scheduledAt:"2099-01-02T11:00:00.000Z"}}/></QueryClientProvider>);
  const button = screen.getByRole("button",{name:/Move to/});
  await waitFor(()=>expect(button).toBeEnabled());
  fireEvent.click(button);
  await waitFor(()=>expect(done).toHaveBeenCalledTimes(1));
  expect(telegramAdSalesApi.updatePlacement).toHaveBeenCalledWith("sale","ad",{
    scheduledAt:"2099-01-03T11:00:00.000Z",expectedUpdatedAt:"original",
  });
  expect(invalidateTelegramAdSalesDerivedQueries).toHaveBeenCalledWith(client,expect.objectContaining({recognition:true,analytics:true}));
});

it("without the dashboard does not offer a sold place and warns when its time is typed", async ()=>{
  access.current={isOwner:false,permissionKeys:["adSales.sales.view"]};
  const slot=(time:string,state:"AVAILABLE"|"OCCUPIED")=>({slotId:time,title:null,time,scheduledAt:`2099-01-03T${time}:00.000Z`,
    timezone:"UTC",kind:"AD" as const,state});
  vi.mocked(api.occurrencesByChannels).mockResolvedValue({a:[slot("14:00","AVAILABLE"),slot("18:00","OCCUPIED")]} as never);
  try {
    render(<QueryClientProvider client={new QueryClient()}><MoveDialog initial="2099-01-03" zone="UTC" close={vi.fn()} done={vi.fn()}
      p={{now:0,ru:false,period:"week",today:"2099-01-02",days:[],day:"2099-01-03",channels:[{id:"a",title:"First"}],
        data:new Map(),open:vi.fn(),add:vi.fn(),move:vi.fn(),select:vi.fn(),showDay:vi.fn(),canMove:()=>true}}
      event={{kind:"AD",title:"Ad",slotId:null,id:"ad",adSaleId:"sale",channelId:"a",time:"11:00",
        scheduledAt:"2099-01-02T11:00:00.000Z"}}/></QueryClientProvider>);
    expect(await screen.findByRole("button",{name:"14:00"})).toBeVisible();
    expect(screen.queryByRole("button",{name:"18:00"})).toBeNull();
    fireEvent.change(screen.getByLabelText("Custom time"),{target:{value:"18:00"}});
    expect(await screen.findByText(/Overlaps another publication.*First/)).toBeVisible();
  } finally {access.current={isOwner:true,permissionKeys:[]};}
});

it("says how long an ad stays on top and still lets the person move the post there", async ()=>{
  vi.mocked(api.dashboardCalendar).mockResolvedValueOnce({ adSlotsByChannel:{},publications:[],carriedTops:[],placements:[{
    id:"ad",channelId:"a",title:"Ad",scheduledAt:"2099-01-03T10:00:00.000Z",publishedAt:null,deletedAt:null,topMinutes:60,
  } as DashboardAdPlacement] });
  const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
  render(<QueryClientProvider client={client}><MoveDialog initial="2099-01-03" zone="Europe/Kyiv" close={vi.fn()} done={vi.fn()}
    p={{ru:true,period:"week",today:"2099-01-02",now:0,days:[],day:"2099-01-03",channels:[{id:"a",title:"First"}],
      data:new Map(),open:vi.fn(),add:vi.fn(),move:vi.fn(),select:vi.fn(),showDay:vi.fn(),canMove:()=>true}}
    event={{kind:"CONTENT",title:"Post",slotId:null,id:"post",channelId:"a",time:"12:10",
      scheduledAt:"2099-01-02T10:10:00.000Z"}}/></QueryClientProvider>);
  expect(await screen.findByText("В 12:00 стоит реклама, она простоит в топе 10 мин")).toBeVisible();
  expect(screen.queryByText(/Пересечение/)).toBeNull();
  expect(screen.getByRole("button",{name:/Перенести на/})).toBeEnabled();
});
