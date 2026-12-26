import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DashboardIntakeTest, DashboardPostcardEvidence, DashboardTheoryTest } from "@telegram-system/shared";
import { completeDashboardTheory, getDashboardIntakeTest, getDashboardTheories, getDashboardTheoryEvidence, reopenDashboardTheory } from "@/lib/api";
import { AnalyticsTests } from "./analytics-tests";

vi.mock("@/providers/finance-display-provider", () => ({ useFinanceDisplay: () => ({}) }));
vi.mock("@/lib/api", () => ({
  completeDashboardTheory: vi.fn(),
  getDashboardIntakeTest: vi.fn(),
  getDashboardTheories: vi.fn(),
  getDashboardTheoryEvidence: vi.fn(),
  reopenDashboardTheory: vi.fn(),
  setDashboardTheoryStart: vi.fn(),
}));

const vp: DashboardTheoryTest = { id: "vp", title: "VP", startedOn: "2026-12-12", endedOn: null, outcome: null };
const intake = (reachedAt: string | null) => ({
  sample: 100, since: "2026-12-26T16:29:00.000Z", startedAt: null, missing: [],
  channels: [{ id: "a", title: "Channel A", avatarPresentation: null, admitted: 40, reachedAt, firstAt: reachedAt, dataComplete: true, day1: null, day2: null, day3: null, week: null }],
}) as DashboardIntakeTest;
const evidence = (viewsReason: string | null, views: number | null = null) =>
  ({ channels: [], periodReport: { views, viewsReason, currency: "USD" } }) as unknown as DashboardPostcardEvidence;

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>
    <AnalyticsTests period={{ dateFrom: "2026-12-01", dateTo: "2026-12-31" }} />
  </QueryClientProvider>);
}

afterEach(() => { vi.useRealTimers(); });

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getDashboardIntakeTest).mockResolvedValue(intake(null));
  vi.mocked(getDashboardTheories).mockResolvedValue({ canManage: true, vpTestId: "vp", tests: [vp] });
  vi.mocked(getDashboardTheoryEvidence).mockResolvedValue(evidence("no_posts"));
});

it("shows both running tests and says there is nothing to count before the first post", async () => {
  show();
  expect(await screen.findByText("Test: admit 100 requests")).toBeVisible();
  expect(getDashboardIntakeTest).toHaveBeenCalledWith({ since: "2026-12-26T16:29:00.000Z" });
  expect(screen.getByText("no one accepted yet")).toBeVisible();
  expect(await screen.findByText("Dec 12 – today, running")).toBeVisible();
  expect(await screen.findByText(/Nothing to count yet/)).toBeVisible();
  expect(screen.queryByText("Compare the results")).toBeNull();
});

it("says the data is incomplete instead of showing the recorded number as accepted", async () => {
  const data = intake("2026-12-26T16:40:00.000Z");
  vi.mocked(getDashboardIntakeTest).mockResolvedValue({ ...data, channels: [{ ...data.channels[0], admitted: 1, dataComplete: false }] });
  show();
  expect(await screen.findByText("incomplete data")).toBeVisible();
  expect(screen.queryByText("accepted 1")).toBeNull();
});

it("folds a channel to what stayed of the accepted and opens the 24/48/72 hours", async () => {
  const data = intake("2026-12-26T16:40:00.000Z");
  const win = (n: number) => ({ complete: n < 3, posts: 1, views: 100 * n, reactions: n, left: n, accepted: 99, remaining: 99 - n, totalLeft: n + 10 });
  vi.mocked(getDashboardIntakeTest).mockResolvedValue({ ...data, channels: [{ ...data.channels[0], admitted: 99, day1: win(1), day2: win(2), day3: win(3) }] });
  show();
  expect(await screen.findByText("96 of 99 stayed")).toBeVisible();
  expect(screen.getByText("left 3 · views 300")).toBeVisible();
  const channel = screen.getByText("96 of 99 stayed").closest("details")!;
  expect(channel).not.toHaveAttribute("open");
  channel.open = true;
  expect(screen.getByRole("columnheader", { name: "24 h" })).toBeVisible();
  expect(screen.getByRole("columnheader", { name: "72 h (running)" })).toBeVisible();
  expect(screen.getByRole("row", { name: /Accepted 99 99 99/ })).toBeVisible();
  expect(screen.getByRole("row", { name: /Left from tracked joins 11 12 13/ })).toBeVisible();
  expect(screen.getByRole("row", { name: /Remaining 98 97 96/ })).toBeVisible();
  expect(screen.getByRole("row", { name: /Views 100 200 300/ })).toBeVisible();
});

it("says that the figures of a finished week are the result of seven days", async () => {
  const data = intake("2026-12-26T16:40:00.000Z");
  const week = { complete: true, posts: 1, views: 700, reactions: 1, left: 9, accepted: 99, remaining: 90, totalLeft: 9 };
  vi.mocked(getDashboardIntakeTest).mockResolvedValue({ ...data, channels: [{ ...data.channels[0], admitted: 120, week }] });
  show();
  expect(await screen.findByText("90 of 99 stayed")).toBeVisible();
  expect(screen.getByText("left 9 · views 700 · result of 7 days")).toBeVisible();
});

it("shows the requests from cross-promotion even when the posts of the period are not found", async () => {
  vi.mocked(getDashboardTheoryEvidence).mockResolvedValue(
    { channels: [], periodReport: { views: null, viewsReason: "no_posts", leads: 7, left: 2, currency: "USD" } } as unknown as DashboardPostcardEvidence);
  show();
  expect(await screen.findByText("Leads")).toBeVisible();
  expect(screen.getByText("7")).toBeVisible();
  expect(screen.getByText(/No data: no cross-promotion posts/)).toBeVisible();
  expect(screen.queryByText(/Nothing to count yet/)).toBeNull();
});

it("shows views, requests and unsubscribes of cross-promotion together", async () => {
  vi.mocked(getDashboardTheoryEvidence).mockResolvedValue(
    { channels: [], periodReport: { views: 130, viewsReason: null, leads: 7, left: 2, currency: "USD" } } as unknown as DashboardPostcardEvidence);
  show();
  expect(await screen.findByText("130")).toBeVisible();
  expect(screen.getByText("7")).toBeVisible();
  expect(screen.getByText("2")).toBeVisible();
  expect(screen.queryByText(/Nothing to count yet/)).toBeNull();
});

it("says the views are a partial sum and does not price a view against partial views", async () => {
  vi.mocked(getDashboardTheoryEvidence).mockResolvedValue(
    { channels: [], periodReport: { views: 20, viewsReason: null, viewsPostsCounted: 2, viewsPostsTotal: 3, leads: 7, left: 2, cost: 100, costPerView: null, currency: "USD" } } as unknown as DashboardPostcardEvidence);
  show();
  expect(await screen.findByText(/from 2 of 3 posts, 1 have no views/)).toBeVisible();
  const prices = screen.getByText("Spending and prices").closest("details")!;
  expect(prices).not.toHaveAttribute("open");
  expect(within(prices).getAllByText(/views are not counted for every post/).length).toBe(2);
  expect(within(prices).queryByText("Leads")).toBeNull();
});

it("lists the figures once there are posts and explains the missing ones", async () => {
  vi.mocked(getDashboardTheoryEvidence).mockResolvedValue(evidence(null, 1234));
  show();
  expect(await screen.findByText("1,234")).toBeVisible();
  expect(screen.getAllByText(/^No data:/).length).toBeGreaterThan(0);
});

it("asks before a verdict: cancel saves nothing, finish saves it and shows how the test ended", async () => {
  vi.mocked(completeDashboardTheory).mockResolvedValue({ ...vp, endedOn: "2026-12-20", outcome: "FAILURE" });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Unsuccessful" }));
  expect(screen.getByRole("dialog", { name: "Finish the test as unsuccessful?" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(completeDashboardTheory).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Unsuccessful" }));
  fireEvent.click(screen.getByRole("button", { name: "Finish" }));
  expect(await screen.findByText("Dec 12 – Dec 20")).toBeVisible();
  expect(screen.getByText("unsuccessful")).toBeVisible();
  expect(completeDashboardTheory).toHaveBeenCalledWith("vp", expect.objectContaining({ outcome: "FAILURE" }));
  expect(screen.queryByRole("button", { name: "Successful" })).toBeNull();
});

it("gives a member without the right no verdict buttons and says when saving failed", async () => {
  vi.mocked(completeDashboardTheory).mockRejectedValue(new Error("offline"));
  const first = show();
  fireEvent.click(await screen.findByRole("button", { name: "Successful" }));
  fireEvent.click(screen.getByRole("button", { name: "Finish" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not save the experiment.");
  first.unmount();
  vi.mocked(getDashboardTheories).mockResolvedValue({ canManage: false, vpTestId: "vp", tests: [vp] });
  show();
  await screen.findByText("Dec 12 – today, running");
  expect(screen.queryByRole("button", { name: "Successful" })).toBeNull();
});

it("ends the test on the day of the confirmation when the page stayed open over midnight", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-24T23:59:00Z"));
  vi.mocked(completeDashboardTheory).mockResolvedValue({ ...vp, endedOn: "2026-12-25", outcome: "SUCCESS" });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Successful" }));
  vi.setSystemTime(new Date("2026-12-25T00:00:30Z"));
  fireEvent.click(screen.getByRole("button", { name: "Finish" }));
  await screen.findByText("Dec 12 – Dec 25");
  expect(completeDashboardTheory).toHaveBeenCalledWith("vp", { endedOn: "2026-12-25", outcome: "SUCCESS" });
});

const finished: DashboardTheoryTest[] = [
  { id: "old", title: "Old", startedOn: "2026-10-01", endedOn: "2026-10-20", outcome: "SUCCESS" },
  { ...vp, endedOn: "2026-12-20", outcome: "FAILURE" },
];

it("keeps the last verdict on the card and opens that test again", async () => {
  vi.mocked(getDashboardTheories).mockResolvedValue({ canManage: true, vpTestId: "vp", tests: finished });
  vi.mocked(reopenDashboardTheory).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(vp);
  show();
  expect(await screen.findByText("Dec 12 – Dec 20")).toBeVisible();
  expect(screen.getByText("unsuccessful")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Open again" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not save the experiment.");
  fireEvent.click(screen.getByRole("button", { name: "Open again" }));
  expect(await screen.findByText("Dec 12 – today, running")).toBeVisible();
  expect(reopenDashboardTheory).toHaveBeenLastCalledWith("vp");
  expect(screen.getByRole("button", { name: "Successful" })).toBeEnabled();
  expect(screen.queryByText("unsuccessful")).toBeNull();
});

it("shows the verdict but no way back to a member without the right", async () => {
  vi.mocked(getDashboardTheories).mockResolvedValue({ canManage: false, vpTestId: "vp", tests: finished });
  show();
  expect(await screen.findByText("unsuccessful")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Open again" })).toBeNull();
});

it("keeps a reopened test that is not about cross-promotion on the page as running, also after a reload", async () => {
  const other: DashboardTheoryTest = { id: "other", title: "Other", startedOn: "2026-12-01", endedOn: null, outcome: null };
  const vpEnded: DashboardTheoryTest = { ...vp, endedOn: "2026-12-10", outcome: "SUCCESS" };
  const otherEnded: DashboardTheoryTest = { ...other, endedOn: "2026-12-20", outcome: "FAILURE" };
  vi.mocked(getDashboardTheories).mockResolvedValue({ canManage: true, vpTestId: "vp", tests: [vpEnded, other] });
  vi.mocked(completeDashboardTheory).mockResolvedValue(otherEnded);
  vi.mocked(reopenDashboardTheory).mockResolvedValue(other);
  const first = show();
  fireEvent.click(await screen.findByRole("button", { name: "Unsuccessful" }));
  fireEvent.click(screen.getByRole("button", { name: "Finish" }));
  expect(await screen.findByText("Dec 1 – Dec 20")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Open again" }));
  expect(await screen.findByText("Dec 1 – today, running")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Other" })).toBeVisible();
  expect(completeDashboardTheory).toHaveBeenCalledWith("other", expect.objectContaining({ outcome: "FAILURE" }));
  expect(reopenDashboardTheory).toHaveBeenCalledWith("other");
  first.unmount();
  show();
  expect(await screen.findByText("Dec 1 – today, running")).toBeVisible();
});

it("shows the running cross-promotion test first when another test runs too", async () => {
  vi.mocked(getDashboardTheories).mockResolvedValue({ canManage: true, vpTestId: "vp", tests: [
    { ...vp, id: "other", title: "Other", startedOn: "2026-12-15" }, vp,
  ] });
  show();
  expect(await screen.findByRole("heading", { name: "Cross-promotion only in Listivky" })).toBeVisible();
});
