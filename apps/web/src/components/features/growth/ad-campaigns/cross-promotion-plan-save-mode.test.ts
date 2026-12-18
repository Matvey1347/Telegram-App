import { describe, expect, it } from "vitest";
import {
  classifyPlanSave,
  type CreateCrossPromotionPlanPayload,
  type CrossPromotionPlan,
  type SaveOperationKind,
  type SaveRoute,
} from "@telegram-system/shared";
import { crossPromotionSavePath } from "./cross-promotion-plan-save-mode";

const NOW = Date.parse("2026-12-18T10:00:00.000Z");
const PAST = "2026-12-18T08:10:00.000Z";
const FUTURE = "2026-12-18T15:10:00.000Z";
const LATER = "2026-12-18T16:10:00.000Z";

type Slot = { id: string; at: string; text?: string; published?: boolean };
const post = (text = "post") => ({ text }) as never;
const publications = (slots: Slot[]) =>
  slots.map((slot) => ({
    id: slot.id,
    post: post(slot.text),
    placements: [{ telegramChannelId: "ch", scheduledAt: slot.at }],
  }));
const form = (slots: Slot[], over: Partial<CreateCrossPromotionPlanPayload> = {}) =>
  ({
    kind: "DIRECT_MUTUAL",
    title: "VP",
    publisherChannelIds: ["ch"],
    targets: [],
    scheduledAt: slots[0]?.at ?? PAST,
    publicationPost: { publisherPublications: publications(slots) },
    ...over,
  }) as CreateCrossPromotionPlanPayload;
const stored = (
  status: CrossPromotionPlan["status"],
  slots: Slot[],
  scheduledAt = slots[0].at,
) =>
  ({
    ...form(slots),
    id: "plan",
    status,
    scheduledAt,
    placementPostIds: slots.map((slot) => ({
      telegramChannelId: "ch",
      managedPostId: `m-${slot.id}`,
      publicationId: slot.id,
      isPublishedInTelegram: slot.published ?? false,
    })),
  }) as unknown as CrossPromotionPlan;

const sent: Slot = { id: "a", at: PAST, published: true };
const unsent: Slot = { id: "b", at: FUTURE };
const running = (...slots: Slot[]) => stored("ACTIVE", slots);

type Case = [
  row: string,
  plan: CrossPromotionPlan | null,
  next: CreateCrossPromotionPlanPayload,
  route: SaveRoute,
  kinds: SaveOperationKind[],
  refusal?: string,
];

// Every row is a row of docs/telegram/CROSS_PROMOTION_SAVE_MODEL.md.
const cases: Case[] = [
  ["new plan", null, form([unsent]), "SCHEDULE_NEW", []],
  ["1 meta of a running plan", running(sent, unsent), form([sent, unsent], { title: "Renamed" }), "SAVE_HISTORY", ["edit-meta"]],
  ["1b meta of a draft", stored("DRAFT", [unsent]), form([unsent], { title: "Renamed" }), "RESCHEDULE_ALL", ["edit-meta"]],
  ["2 meta of a cancelled plan", stored("CANCELLED", [sent]), form([sent], { title: "Renamed" }), "REFUSE", ["edit-meta"], "CROSS_PROMOTION_PLAN_CANCELLED"],
  ["3 add a future slot", running(sent, unsent), form([sent, unsent, { id: "c", at: LATER }]), "ADD_PLACEMENTS", ["add"]],
  ["4 add a future slot to a finished plan", stored("COMPLETED", [sent]), form([sent, { id: "c", at: LATER }]), "ADD_PLACEMENTS", ["add"]],
  ["5 add a past slot", running(sent, unsent), form([sent, unsent, { id: "c", at: "2026-12-18T09:10:00.000Z" }]), "SAVE_HISTORY", ["add"]],
  ["7 move a sent slot", running(sent, unsent), form([{ ...sent, at: "2026-12-18T07:10:00.000Z" }, unsent]), "SAVE_HISTORY", ["move"]],
  ["8 move an unsent slot", running(sent, unsent), form([sent, { ...unsent, at: LATER }]), "REFUSE", ["move"], "CROSS_PROMOTION_UNSENT_SLOT_CHANGE"],
  ["9 remove a sent slot", running(sent, unsent), form([unsent]), "SAVE_HISTORY", ["remove"]],
  ["10 remove an unsent slot", running(sent, unsent), form([sent]), "REFUSE", ["remove"], "CROSS_PROMOTION_UNSENT_SLOT_CHANGE"],
  ["11 edit an unsent slot's content", running(sent, unsent), form([sent, { ...unsent, text: "new" }]), "SAVE_HISTORY", ["edit-content"]],
  ["12 edit a sent slot's content", running(sent, unsent), form([{ ...sent, text: "new" }, unsent]), "SAVE_HISTORY", ["edit-content"]],
  ["14 move a failed slot (unsent, past time)", running({ ...unsent, at: PAST }), form([{ ...unsent, at: LATER }]), "REFUSE", ["move"], "CROSS_PROMOTION_UNSENT_SLOT_CHANGE"],
  ["15 nothing started", stored("SCHEDULED", [unsent]), form([{ ...unsent, at: LATER }]), "RESCHEDULE_ALL", ["move"]],
  ["16 draft with a passed anchor", stored("DRAFT", [sent]), form([sent]), "RESCHEDULE_ALL", []],
  ["unchanged save of a running plan", running(sent, unsent), form([sent, unsent]), "SAVE_HISTORY", []],
  ["editor cuts the seconds of a stored time", running(sent, { ...unsent, at: "2026-12-18T15:10:30.000Z" }), form([sent, unsent]), "SAVE_HISTORY", []],
  ["add and move an unsent slot together", running(sent, unsent), form([sent, { ...unsent, at: LATER }, { id: "c", at: LATER }]), "REFUSE", ["move", "add"], "CROSS_PROMOTION_UNSENT_SLOT_CHANGE"],
];

describe("classifyPlanSave", () => {
  it.each(cases)("%s", (_row, plan, next, route, kinds, refusal) => {
    const decision = classifyPlanSave(plan, next, NOW);
    expect(decision.route).toBe(route);
    expect(decision.operations.map(({ kind }) => kind).sort()).toEqual([...kinds].sort());
    expect(decision.refusal).toBe(refusal);
  });
});

describe("crossPromotionSavePath", () => {
  it("sends a started plan, even a refused save, to the one server save", () => {
    expect(crossPromotionSavePath(running(sent, unsent), form([sent, { ...unsent, at: LATER }]), NOW)).toBe("SAVE_STARTED");
    expect(crossPromotionSavePath(running(sent, unsent), form([sent, unsent, { id: "c", at: LATER }]), NOW)).toBe("SAVE_STARTED");
  });
  it("routes the rest as the classifier says", () => {
    expect(crossPromotionSavePath(null, form([unsent]), NOW)).toBe("SCHEDULE_NEW");
    expect(crossPromotionSavePath(stored("DRAFT", [unsent]), form([unsent]), NOW)).toBe("RESCHEDULE_ALL");
  });
});
