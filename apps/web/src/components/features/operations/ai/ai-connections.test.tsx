import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AiProviderConnections } from "@telegram-system/shared";
import { AiConnectionsPanel } from "./ai-connections";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  saveKey: vi.fn(),
  setEnabled: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("@/lib/features/operations/ai-api", () => ({ aiConnectionsApi: api }));

const view = (
  status: AiProviderConnections["connections"][number]["status"],
  canManage = true,
): AiProviderConnections => ({
  workspaceId: "ws",
  canManage,
  subscription: {
    status: "NOT_CONNECTED",
    hint: null,
    lastCheckedAt: null,
    limitedUntil: null,
    useForText: true,
    useForImages: true,
    fallbackToApi: true,
  },
  connections: [
    {
      kind: "OPENAI_API",
      status,
      hint: status === "NOT_CONNECTED" ? null : "…WXYZ",
      lastCheckedAt: null,
      lastError: null,
      serverKeyAvailable: true,
    },
  ],
});
const show = (client = new QueryClient()) =>
  render(
    <QueryClientProvider client={client}>
      <AiConnectionsPanel workspaceId="ws" />
    </QueryClientProvider>,
  );

describe("AI connections", () => {
  beforeEach(() => vi.clearAllMocks());

  it("saves a key, clears the field and shows only the masked ending", async () => {
    api.list.mockResolvedValue(view("NOT_CONNECTED"));
    api.saveKey.mockResolvedValue(view("CONNECTED"));
    show();
    const field = await screen.findByLabelText("New key");
    expect(field).toHaveAttribute("type", "password");
    expect(screen.getByText("The Nexeloq server key is used.")).toBeTruthy();
    fireEvent.change(field, { target: { value: " sk-secret " } });
    fireEvent.click(screen.getByRole("button", { name: "Check and save" }));
    expect(await screen.findByText("Connected · …WXYZ")).toBeTruthy();
    expect(api.saveKey).toHaveBeenCalledWith("OPENAI_API", "sk-secret");
    expect(field).toHaveValue("");
  });

  it("explains a refused key and keeps the connection list", async () => {
    api.list.mockResolvedValue(view("NOT_CONNECTED"));
    api.saveKey.mockRejectedValue(
      Object.assign(new Error(), {
        isAxiosError: true,
        config: { data: JSON.stringify({ apiKey: "sk-bad" }) },
        response: { status: 400, data: { message: "AI_KEY_INVALID" } },
      }),
    );
    const client = new QueryClient();
    show(client);
    fireEvent.change(await screen.findByLabelText("New key"), {
      target: { value: "sk-bad" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Check and save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "OpenAI does not accept this key.",
    );
    const [{ state }] = client.getMutationCache().getAll();
    expect(JSON.stringify([state.variables, { ...state.error }])).not.toContain("sk-bad");
  });

  it("turns a key off and deletes it", async () => {
    api.list.mockResolvedValue(view("CONNECTED"));
    api.setEnabled.mockResolvedValue(view("DISABLED"));
    api.remove.mockResolvedValue(view("NOT_CONNECTED"));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Turn off" }));
    await screen.findByRole("button", { name: "Turn on" });
    expect(api.setEnabled).toHaveBeenCalledWith("OPENAI_API", false);
    fireEvent.click(screen.getByRole("button", { name: "Delete key" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Delete key" })).toBeNull(),
    );
  });

  it("hides the controls from people without the management right", async () => {
    api.list.mockResolvedValue(view("CONNECTED", false));
    show();
    await screen.findByText("Connected · …WXYZ");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
