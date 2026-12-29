import { expect, it, vi } from "vitest";
import { telegramAdSalesApi, telegramChannelsApi } from "@/lib/api";
import { crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { canMove, moveOne, targetTime } from "./calendar-move";
import type { Event } from "./calendar-data";

vi.mock("@/lib/api", () => ({ telegramAdSalesApi:{ updatePlacement:vi.fn() }, telegramChannelsApi:{ scheduleManagedPost:vi.fn() } }));
vi.mock("@/lib/features/growth/cross-promotion-plans-api", () => ({ crossPromotionPlansApi:{ movePublicationTimes:vi.fn().mockResolvedValue({ channels:[] }) } }));
const from = "2030-01-03T11:00:00.000Z", to = "2030-01-04T11:00:00.000Z";
const ad: Event = { kind:"AD", id:"one", adSaleId:"sale", scheduledAt:from, time:"11:00", title:"Example", slotId:null, channelId:"a" };
const access = { isOwner:false, permissionKeys:["posts.schedule"] };

it("refuses past or publishing events and missing edit rights", () => {
  expect(canMove(ad,access,0)).toBe(false);
  expect(canMove(ad,{...access,isOwner:true},Date.parse(to))).toBe(false);
  expect(canMove({...ad,status:"PUBLISHING"},{...access,isOwner:true},0)).toBe(false);
});
it("moves one placement without scheduling an unscheduled reservation", async () => {
  await expect(moveOne(ad,to)).rejects.toThrow();
  await moveOne({...ad,placementUpdatedAt:"version"},to);
  expect(telegramAdSalesApi.updatePlacement).toHaveBeenCalledWith("sale","one",{scheduledAt:to,expectedUpdatedAt:"version"});
});
it("restricts VP moves to the publication and original instant, preserving punctuation in IDs", async () => {
  const vp: Event = {...ad, kind:"VP", adSaleId:null, id:"plan:pub:1:a:"+from, crossPromotionPlanId:"plan"};
  expect(canMove(vp,access,0)).toBe(false);
  expect(canMove(vp,{...access,permissionKeys:["advertising.editOwn","advertising.schedule"]},0)).toBe(true);
  expect(canMove({...vp,kind:"CONTENT",status:"SCHEDULED"},{...access,permissionKeys:["advertising.schedule"]},0)).toBe(false);
  await moveOne(vp,to);
  expect(crossPromotionPlansApi.movePublicationTimes).toHaveBeenCalledWith("plan","pub:1",from,to);
});
it("uses the managed post ID only for a scheduled post", async () => {
  const post: Event = {...ad, kind:"CONTENT", adSaleId:null, status:"SCHEDULED"};
  expect(canMove(post,access,0)).toBe(true);
  await moveOne(post,to);
  expect(telegramChannelsApi.scheduleManagedPost).toHaveBeenCalledWith("a","one",to);
});
it("rejects nonexistent local times instead of silently shifting a publication", () => {
  expect(targetTime("2030-03-31","02:30","Europe/Warsaw")).toBeNull();
  expect(targetTime("2030-03-31","03:30","Europe/Warsaw")).toBe("2030-03-31T01:30:00.000Z");
});
