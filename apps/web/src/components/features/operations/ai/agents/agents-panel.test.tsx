import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentsOverview } from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { agentsApi } from "@/lib/features/operations/agents-api";
import { AgentsPanel } from "./agents-panel";

const design = vi.hoisted(() => ({ v2: false }));
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => design.v2 }));

vi.mock("@/lib/features/operations/agents-api", () => ({
  agentKeys: { overview: (id: string) => ["agents", id] },
  agentsApi: {
    overview: vi.fn(),
    setStopped: vi.fn(),
    setEnabled: vi.fn(),
    run: vi.fn(),
    revert: vi.fn(),
  },
}));

const overview = (patch: Partial<AgentsOverview> = {}): AgentsOverview => ({
  canManage: true,
  stopped: false,
  autopilots: [],
  agents: [
    {
      key: "content",
      name: "Publication agent",
      description: "Improves rubrics",
      enabled: true,
      running: false,
      nextRunAt: "2026-12-29T08:00:00.000Z",
      monthCost: "0.01",
      subjects: [
        { key: "c1", title: "First" },
        { key: "c2", title: "Second" },
      ],
      runs: [
        {
          id: "r1",
          agentKey: "content",
          subjectKey: "c1",
          trigger: "SCHEDULE",
          dryRun: false,
          status: "SUCCEEDED",
          errorCode: null,
          title: "First",
          report: {
            summary: "Views fell by 14%",
            sections: [{ title: "Numbers", items: ["Posts: 151"] }],
          },
          cost: "0.002",
          createdAt: "2026-12-22T08:00:00.000Z",
          completedAt: "2026-12-22T08:01:00.000Z",
        },
      ],
      changes: [
        {
          id: "ch1",
          runId: "r1",
          agentKey: "content",
          subjectKey: "c1",
          subjectTitle: "First",
          kind: "ADD_RUBRIC",
          title: "New rubric",
          reason: "People ask for it",
          evidence: ["2410 views"],
          before: null,
          after: null,
          status: "TESTING",
          outcome: null,
          createdAt: "2026-12-22T08:01:00.000Z",
          decidedAt: null,
        },
      ],
    },
  ],
  ...patch,
});
const openAgent = async () =>
  fireEvent.click(
    await screen.findByRole("button", { name: /^Publication agent/ }),
  );
const show = (data: AgentsOverview) => {
  vi.mocked(agentsApi.overview).mockResolvedValue(data);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AgentsPanel workspaceId="one" />
    </QueryClientProvider>,
  );
};

describe("AgentsPanel", () => {
  beforeEach(() => { vi.clearAllMocks(); design.v2 = false; });

  it("hides stop in v2 while loading and when every agent is off", async () => {
    design.v2 = true;
    const data = overview();
    data.agents[0].enabled = false;
    show(data);
    expect(screen.queryByRole("button", { name: "Stop all agents" })).toBeNull();
    expect(await screen.findByText("Views fell by 14%" )).toBeVisible();
    expect(screen.queryByRole("button", { name: "Stop all agents" })).toBeNull();
  });

  it("keeps stop for enabled agents and resume after a global stop in v2", async () => {
    design.v2 = true;
    vi.mocked(agentsApi.setStopped).mockResolvedValue(overview({ stopped: true }));
    show(overview());
    fireEvent.click(await screen.findByRole("button", { name: "Stop all agents" }));
    expect(await screen.findByRole("button", { name: "Let agents work again" })).toBeVisible();
  });

  it("offers stop when a private agent is active even if visible agents are off", async () => {
    design.v2 = true;
    const data = overview({ anyActive: true });
    data.agents[0].enabled = false;
    show(data);
    expect(await screen.findByRole("button", { name: "Stop all agents" })).toBeVisible();
  });

  it("keeps the global control when there are no visible agents", async () => {
    design.v2 = true;
    show(overview({ anyActive: true, agents: [] }));
    expect(await screen.findByRole("button", { name: "Stop all agents" })).toBeVisible();
  });

  it("shows the report and the change with its reason and numbers", async () => {
    show(overview());
    // The last result is in the list, the rest opens under it.
    expect(await screen.findByText("Views fell by 14%")).toBeInTheDocument();
    expect(screen.queryByText("People ask for it")).toBeNull();
    await openAgent();
    expect(screen.getByText("Posts: 151")).toBeInTheDocument();
    expect(screen.getByText("People ask for it")).toBeInTheDocument();
    expect(screen.getByText("2410 views")).toBeInTheDocument();
  });

  it("undoes a change in one click and shows the answer without a second read", async () => {
    const done = overview();
    done.agents[0].changes[0].status = "REVERTED";
    vi.mocked(agentsApi.revert).mockResolvedValue(done);
    show(overview());
    await openAgent();
    fireEvent.click(
      await screen.findByRole("button", { name: "Undo: New rubric" }),
    );
    expect(await screen.findByText("Undone")).toBeInTheDocument();
    expect(agentsApi.revert).toHaveBeenCalledWith("ch1");
    expect(agentsApi.overview).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /Undo/ })).toBeNull();
  });

  it("asks for a preview without changes even while the agent is off", async () => {
    const off = overview();
    off.agents[0].enabled = false;
    vi.mocked(agentsApi.run).mockResolvedValue(off);
    show(off);
    await openAgent();
    fireEvent.click(
      await screen.findByRole("button", { name: "Preview without changes" }),
    );
    await waitFor(() =>
      expect(agentsApi.run).toHaveBeenCalledWith("content", {
        subjectKey: undefined,
        dryRun: true,
      }),
    );
    expect(screen.getByRole("button", { name: "Run now" })).toBeDisabled();
  });

  it("stops all agents and blocks runs until they are resumed", async () => {
    vi.mocked(agentsApi.setStopped).mockResolvedValue(
      overview({ stopped: true }),
    );
    show(overview());
    await openAgent();
    fireEvent.click(
      await screen.findByRole("button", { name: "Stop all agents" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "All agents are stopped",
    );
    expect(agentsApi.setStopped).toHaveBeenCalledWith(true);
    expect(screen.getByRole("button", { name: "Run now" })).toBeDisabled();
  });

  it("gives no controls to people who may only look", async () => {
    show(overview({ canManage: false }));
    await openAgent();
    expect(await screen.findByText("New rubric")).toBeInTheDocument();
    for (const name of ["Run now", "Stop all agents", "Undo: New rubric"])
      expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("lists channels on autopilot with their state and a way to their settings", async () => {
    const autopilot = {
      channelId: "c1",
      title: "First",
      running: false,
      failed: false,
      lastRunAt: null,
      nextRunAt: null,
    };
    show(
      overview({
        autopilots: [
          autopilot,
          { ...autopilot, channelId: "c2", title: "Second", failed: true },
        ],
      }),
    );
    expect(await screen.findByRole("link", { name: /First/ })).toHaveAttribute(
      "href",
      "/telegram-posts/c1/ai-posting",
    );
    expect(screen.getByRole("link", { name: /Second/ })).toHaveTextContent(
      "Last run failed",
    );
  });

  it("says what is missing when an agent needs the ChatGPT subscription", async () => {
    const data = overview();
    data.agents[0].runs[0] = {
      ...data.agents[0].runs[0],
      status: "FAILED",
      errorCode: "AI_SUBSCRIPTION_REQUIRED",
      report: null,
    };
    show(data);
    fireEvent.click(await screen.findByRole("button", { name: /Publication agent/ }));
    expect(screen.getByText(/A ChatGPT subscription is needed/)).toBeVisible();
  });
});
