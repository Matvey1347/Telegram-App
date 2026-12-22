import { fireEvent, screen } from "@testing-library/react";
import type { CrossPromotionPlan } from "@telegram-system/shared";
import { describe, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { CrossPromotionPlanCard } from "./cross-promotion-plan-card";
import { PromoCard } from "./promo-card";

vi.mock("@/providers/workspace-jobs-provider", () => ({
  useWorkspaceJob: () => ({ job: null }),
}));
vi.mock("@/hooks/use-workspace-timezone", () => ({
  useWorkspaceTimezone: () => "Europe/Kyiv",
}));

const promo = { id: "promo-1", title: "Creo", status: "active", telegramChannelId: "c" } as const;
const plan = {
  id: "plan-1",
  kind: "DIRECT_MUTUAL",
  title: "VP",
  status: "SCHEDULED",
  scheduledAt: "2026-09-15T08:00:00.000Z",
  publicationPost: {},
  publisherResults: [],
  targetResults: [],
} as unknown as CrossPromotionPlan;

function openMenu(title: string) {
  fireEvent.click(screen.getByRole("button", { name: `Actions for ${title}` }));
  return screen.getAllByRole("menuitem").map((item) => item.textContent);
}

describe("card actions menu of real consumers", () => {
  it("keeps promo card actions, order and clicks", () => {
    window.innerWidth = 390;
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    render(
      <PromoCard
        promo={promo}
        onEdit={onEdit}
        onDelete={onDelete}
        onToggleArchive={vi.fn()}
        onToggleClient={vi.fn()}
      />,
    );
    expect(openMenu("Creo")).toEqual([
      "Edit",
      "Send to bot",
      "Move to client promos",
      "Archive",
      "Delete",
    ]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    openMenu("Creo");
    const remove = screen.getByRole("menuitem", { name: "Delete" });
    expect(remove).toHaveClass("text-rose-300");
    fireEvent.click(remove);
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it.each([
    [{}, ["Edit promotion", "Send confirmation to bot", "Delete"]],
    [{ status: "DRAFT" }, ["Continue draft", "Delete"]],
    [{ status: "DRAFT", lastError: "boom" }, ["Edit promotion", "Continue scheduling", "Delete"]],
    [{ status: "CANCELLED" }, ["Send confirmation to bot", "Delete"]],
  ] as const)("keeps promotion card actions for %o", (patch, labels) => {
    window.innerWidth = 390;
    render(
      <CrossPromotionPlanCard
        plan={{ ...plan, ...patch }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onResume={vi.fn()}
        onSendToBot={vi.fn()}
      />,
    );
    expect(openMenu("VP")).toEqual(labels);
  });
});
