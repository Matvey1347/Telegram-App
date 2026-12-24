import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { agentsApi, leadChatApi } from "@/lib/features/operations/agents-api";
import { AgentChat } from "./agent-chat";

vi.mock("@/lib/features/operations/agents-api", () => ({
  agentKeys: {
    overview: (id: string) => ["agents", id],
    messages: (id: string) => ["messages", id],
  },
  agentsApi: { run: vi.fn(), setEnabled: vi.fn() },
  leadChatApi: { messages: vi.fn(), send: vi.fn() },
}));

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AgentChat
        workspaceId="one"
        busy={false}
        act={(start) => void start()}
      />
    </QueryClientProvider>,
  );
const write = async (text: string) => {
  const field = await screen.findByLabelText("Message");
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: "Enter" });
  return field;
};

describe("AgentChat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(leadChatApi.messages).mockResolvedValue({ messages: [] });
  });

  it("sends the question and shows the answer with its numbers", async () => {
    vi.mocked(leadChatApi.send).mockResolvedValue({
      messages: [
        { id: "1", author: "OWNER", text: "How is money?", facts: [], proposal: null, createdAt: "2026-12-22T09:00:00.000Z" },
        { id: "2", author: "AGENT", text: "Still a loss", facts: ["Profit: −4 427"], proposal: null, createdAt: "2026-12-22T09:00:01.000Z" },
      ],
    });
    show();
    const field = await write("How is money?");
    expect(await screen.findByText("Still a loss")).toBeInTheDocument();
    expect(screen.getByText("Profit: −4 427")).toBeInTheDocument();
    expect(field).toHaveValue("");
  });

  it("starts an agent only after the owner presses the offered button", async () => {
    const proposal = {
      type: "PREVIEW" as const,
      agentKey: "content",
      agentName: "Publication agent",
      subjectKey: "c1",
      subjectTitle: "My channel",
    };
    const answer = {
      author: "AGENT" as const,
      text: "I can show it",
      facts: [],
      createdAt: "2026-12-22T09:00:01.000Z",
    };
    vi.mocked(leadChatApi.messages).mockResolvedValue({
      messages: [
        // An old offer is history, not a button.
        { ...answer, id: "1", proposal: { ...proposal, type: "DISABLE" } },
        { ...answer, id: "2", proposal },
      ],
    });
    show();
    const button = await screen.findByRole("button", {
      name: /Publication agent, My channel/,
    });
    expect(screen.queryByText(/Switch off/)).not.toBeInTheDocument();
    expect(agentsApi.run).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(agentsApi.run).toHaveBeenCalledWith("content", {
      subjectKey: "c1",
      dryRun: true,
    });
    expect(agentsApi.setEnabled).not.toHaveBeenCalled();
  });

  it("keeps the text when there is no answer", async () => {
    vi.mocked(leadChatApi.send).mockRejectedValue(new Error("no"));
    show();
    const field = await write("How is money?");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(field).toHaveValue("How is money?");
    await waitFor(() => expect(leadChatApi.send).toHaveBeenCalledTimes(1));
  });
});
