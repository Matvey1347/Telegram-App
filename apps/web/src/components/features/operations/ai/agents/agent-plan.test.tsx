import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentPlanItemView } from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { leadPlanApi, salesPlanApi } from "@/lib/features/operations/agents-api";
import { AgentPlan } from "./agent-plan";

vi.mock("@/lib/features/operations/agents-api", () => ({
  agentKeys: {
    overview: (id: string) => ["agents", id],
    plan: (id: string, key: string) => ["plan", id, key],
  },
  leadPlanApi: { items: vi.fn(), decide: vi.fn() },
  salesPlanApi: { items: vi.fn(), decide: vi.fn() },
}));

const item = (over: Partial<AgentPlanItemView> = {}): AgentPlanItemView => ({
  id: "1",
  kind: "DECISION",
  title: "Answer the clients",
  reason: "They wait",
  evidence: ["Waiting: 47"],
  command: null,
  status: "PROPOSED",
  createdAt: "2026-12-22T09:00:00.000Z",
  decidedAt: null,
  ...over,
});
const command = {
  type: "RUN" as const,
  agentKey: "content",
  agentName: "Publication agent",
  subjectKey: "c1",
  subjectTitle: "My channel",
};
const show = (items: AgentPlanItemView[], stopped = false) => {
  vi.mocked(leadPlanApi.items).mockResolvedValue({ items });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const refresh = vi.spyOn(client, "invalidateQueries");
  const page = (reportId: string) => (
    <QueryClientProvider client={client}>
      <AgentPlan agentKey="lead" workspaceId="one" stopped={stopped} reportId={reportId} />
    </QueryClientProvider>
  );
  const { rerender } = render(page("r1"));
  return { refresh, report: (id: string) => rerender(page(id)) };
};

describe("AgentPlan", () => {
  beforeEach(() => vi.clearAllMocks());

  it("moves a line the owner agrees with into work", async () => {
    show([item()]);
    vi.mocked(leadPlanApi.decide).mockResolvedValue({
      items: [item({ status: "ACCEPTED" })],
    });
    expect(await screen.findByText("Waiting: 47")).toBeInTheDocument();
    expect(leadPlanApi.decide).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Agree: Answer the clients" }),
    );
    expect(
      await screen.findByRole("list", { name: "Agreed, in progress" }),
    ).toHaveTextContent("Answer the clients");
    expect(leadPlanApi.decide).toHaveBeenCalledWith("1", "ACCEPT");
    expect(leadPlanApi.items).toHaveBeenCalledTimes(1);
  });

  it("says that agreeing starts an agent and then refreshes its state", async () => {
    const { refresh } = show([item({ command })]);
    vi.mocked(leadPlanApi.decide).mockResolvedValue({
      items: [item({ command, status: "DONE" })],
    });
    fireEvent.click(
      await screen.findByRole("button", { name: /Agree and start/ }),
    );
    await waitFor(() =>
      expect(refresh).toHaveBeenCalledWith({ queryKey: ["agents", "one"] }),
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("starts nothing while all agents are stopped, but declining works", async () => {
    show([item({ command })], true);
    expect(
      await screen.findByRole("button", { name: /Agree and start/ }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: /Decline/ })).toBeEnabled();
  });

  it("reads the plan again when the line has been decided elsewhere", async () => {
    show([item()]);
    vi.mocked(leadPlanApi.decide).mockRejectedValue(new Error("409"));
    const agree = await screen.findByRole("button", { name: /Agree/ });
    vi.mocked(leadPlanApi.items).mockResolvedValue({ items: [] });
    fireEvent.click(agree);
    expect(await screen.findByText(/No plan yet/)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("did not work");
  });

  it("reads the plan again when a new report appears", async () => {
    const { report } = show([]);
    expect(await screen.findByText(/No plan yet/)).toBeInTheDocument();
    vi.mocked(leadPlanApi.items).mockResolvedValue({ items: [item()] });
    report("r2");
    expect(await screen.findByText("Answer the clients")).toBeInTheDocument();
    expect(leadPlanApi.items).toHaveBeenCalledTimes(2);
  });

  it("keeps the sales agent's plan apart and says that agreeing changes no deal", async () => {
    vi.mocked(salesPlanApi.items).mockResolvedValue({ items: [item({ title: "Move the ad" })] });
    vi.mocked(salesPlanApi.decide).mockResolvedValue({ items: [] });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AgentPlan agentKey="sales" workspaceId="one" stopped={false} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Agree: Move the ad" }));
    await waitFor(() => expect(salesPlanApi.decide).toHaveBeenCalledWith("1", "ACCEPT"));
    expect(screen.getByText(/does not change the deal/)).toBeInTheDocument();
    expect(leadPlanApi.items).not.toHaveBeenCalled();
    expect(leadPlanApi.decide).not.toHaveBeenCalled();
  });
});
