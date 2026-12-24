import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TelegramCalendarPlannerFormatSettings } from "./telegram-calendar-planner-format-settings";

vi.mock("./telegram-planner-format-controls", () => ({
  PlannerFormatEmojiPicker: () => <span />,
}));
vi.mock("../managed-post-identity", () => ({ PostIcon: () => <span /> }));

function buildModel(overrides: Record<string, unknown> = {}) {
  return {
    autoPlannerMode: "system",
    t: (key: string, params?: { name?: string }) => (params?.name ? `${key}:${params.name}` : key),
    plannerFormats: { isLoading: false, data: [{ id: "f1", name: "Reels", icon: "" }] },
    newPlannerFormatIcon: "",
    autoPlannerBusy: false,
    setNewPlannerFormatIcon: vi.fn(),
    pushToast: vi.fn(),
    localizedApiError: vi.fn(),
    newPlannerFormatName: "",
    setNewPlannerFormatName: vi.fn(),
    createPlannerFormat: vi.fn(),
    plannerSlotGroupsByFormatId: new Map([
      ["f1", [{ id: "s1", timePostIds: [], groupIds: [], slots: [{ time: "10:00" }] }]],
    ]),
    plannerSlotDraftsByFormatId: {},
    plannerFormatDraftsById: {},
    editingPlannerFormatIds: ["f1"],
    updatePlannerFormatDraft: vi.fn(),
    savePlannerFormatDraft: vi.fn(),
    setPlannerFormatDraftsById: vi.fn(),
    setEditingPlannerFormatIds: vi.fn(),
    setDeletingPlannerFormat: vi.fn(),
    plannerSlotEditDraftsById: {},
    plannerTimePostsById: new Map(),
    editingPlannerSlotGroupIds: ["s1"],
    plannerTimePostsByTime: new Map(),
    postGroupsById: new Map(),
    updatePlannerSlotGroupEditDraft: vi.fn(),
    plannerGroupOptions: [],
    plannerTimePostOptions: [],
    savePlannerSlotGroupEditDraft: vi.fn(),
    resetPlannerSlotEditDraft: vi.fn(),
    setEditingPlannerSlotGroupIds: vi.fn(),
    setDeletingPlannerSlotGroup: vi.fn(),
    setPlannerSlotDraftsByFormatId: vi.fn(),
    createPlannerSlot: vi.fn(),
    ...overrides,
  };
}

describe("TelegramCalendarPlannerFormatSettings delete buttons", () => {
  it("shows named red delete buttons for the format and its slot and keeps handlers", () => {
    const model = buildModel();
    render(<TelegramCalendarPlannerFormatSettings model={model as never} />);
    const formatDelete = screen.getByRole("button", { name: "telegram.posts.calendar.deleteNamedFormat:Reels" });
    const slotDelete = screen.getByRole("button", { name: "telegram.posts.calendar.deleteSlot" });
    for (const button of [formatDelete, slotDelete]) {
      expect(button).toHaveClass("border-red-700", "text-red-300");
    }
    fireEvent.click(formatDelete);
    fireEvent.click(slotDelete);
    expect(model.setDeletingPlannerFormat).toHaveBeenCalledOnce();
    expect(model.setDeletingPlannerSlotGroup).toHaveBeenCalledOnce();
  });

  it("disables both delete buttons while the planner is busy", () => {
    render(<TelegramCalendarPlannerFormatSettings model={buildModel({ autoPlannerBusy: true }) as never} />);
    expect(screen.getByRole("button", { name: "telegram.posts.calendar.deleteNamedFormat:Reels" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "telegram.posts.calendar.deleteSlot" })).toBeDisabled();
  });
});
