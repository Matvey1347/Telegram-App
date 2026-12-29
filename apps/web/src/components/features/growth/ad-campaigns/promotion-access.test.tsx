import { render, renderHook, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CrossPromotionPlan } from "@telegram-system/shared";
import { CrossPromotionPlanCard } from "./cross-promotion-plan-card";
import { MutualPromotionFolderDetailModal } from "./mutual-promotion/mutual-promotion-folder-detail-modal";
import { usePromotionAccess } from "./use-promotion-access";

const auth = vi.hoisted(() => ({ access: undefined as undefined | { isOwner: boolean; permissionKeys: string[] } }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: auth.access } }) }));
vi.mock("@/hooks/use-workspace-timezone", () => ({ useWorkspaceTimezone: () => "Europe/Kyiv" }));
vi.mock("./mutual-promotion/mutual-promotion-attribution-chart", () => ({ MutualPromotionAttributionChart: () => null }));
vi.mock("./mutual-promotion/mutual-promotion-participant-attribution", () => ({
  MutualPromotionParticipantAttribution: () => <p>Attribution figures</p>,
}));

const allowed = (permissionKeys?: string[], isOwner = false) => {
  auth.access = permissionKeys && { isOwner, permissionKeys };
  const access = renderHook(() => usePromotionAccess()).result.current;
  return Object.entries(access).filter(([, value]) => value).map(([name]) => name);
};

describe("usePromotionAccess", () => {
  beforeEach(() => { auth.access = undefined; });

  it.each([
    ["nothing while the access loads", undefined, []],
    ["nothing to an investor", ["advertising.view", "finance.view"], []],
    ["own records to a seller, without scheduling", ["advertising.create", "advertising.editOwn", "advertising.deleteOwn"], ["create", "edit", "remove"]],
    ["scheduling only together with editing", ["posts.schedule"], []],
    ["scheduling with the promotion right", ["advertising.editOwn", "advertising.schedule"], ["edit", "schedule"]],
    ["expenses only with the finance right", ["advertising.editAny", "finance.create", "posts.schedule"], ["edit", "schedule", "expense", "editPromo"]],
  ])("gives %s", (_, keys, expected) => {
    expect(allowed(keys as string[] | undefined)).toEqual(expected);
  });

  it("gives everything to the owner", () => {
    expect(allowed([], true)).toEqual(["create", "edit", "remove", "schedule", "expense", "editPromo"]);
  });
});

describe("read-only promotions", () => {
  it("shows a plan without a way to open or change it", () => {
    render(<CrossPromotionPlanCard plan={{
      id: "plan-1", kind: "OWN_CHANNELS", title: "Own exchange", status: "SCHEDULED", scheduledAt: "2026-09-15T08:00:00.000Z",
      publisherResults: [], targetResults: [], publicationPost: { publisherPlacements: [] }, placementPostIds: [],
    } as unknown as CrossPromotionPlan} />);
    expect(screen.getByRole("heading", { name: /Own exchange/ })).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it.each(["DRAFT", "ACTIVE"])("shows the figures and the expense of a %s folder, without actions", (status) => {
    render(<MutualPromotionFolderDetailModal
      open
      folder={{
        id: "folder-1", title: "Folder", status, startsAt: "2026-09-08T08:00:00.000Z", endsAt: "2026-09-10T08:00:00.000Z",
        participantCount: 1, publisherCount: 1, paidCount: 1, postCount: 1,
        participants: [{
          id: "paid", role: "PAID", channel: { id: "c", title: "Paid channel", photoUrl: null },
          inviteLink: { url: "https://t.me/+x", name: "Link" }, stats: {}, attributionHistory: [],
          expense: { transactionId: "t", accountId: "a", accountName: "Card", amount: 250, currency: "USD" },
        }],
        posts: [{ id: "p", title: "Post", text: "Text", scheduledAt: "2026-09-08T09:00:00.000Z", imageUrls: [], buttonRows: [], deliveries: [] }],
      } as never}
      timezone="Europe/Warsaw" accounts={[]} botConnected={false} botUsername={null} mutating={false} actionError={null} onClose={vi.fn()}
    />);
    expect(screen.getByText("Attribution figures")).toBeInTheDocument();
    expect(screen.getByText(/250/)).toBeInTheDocument();
    expect(screen.getByText(/1\. Post/)).toBeInTheDocument();
    expect(screen.getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent)).toEqual(["Close dialog"]);
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
