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
const chat = vi.hoisted(() => ({
  update: vi.fn(),
  remove: vi.fn(),
  loginStatus: vi.fn(),
  startLogin: vi.fn(),
  cancelLogin: vi.fn(),
}));
vi.mock("@/lib/features/operations/ai-api", () => ({ aiConnectionsApi: api, aiSubscriptionApi: chat }));
const codeShown = { status: "WAITING", url: "https://auth.openai.com/codex/device", code: "ABCD-12345", expiresAt: null };
const noLogin = { status: "NONE", url: null, code: null, expiresAt: null };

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
  beforeEach(() => {
    vi.clearAllMocks();
    chat.loginStatus.mockResolvedValue(noLogin);
  });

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
    expect(api.saveKey).toHaveBeenCalledWith("ws", "OPENAI_API", "sk-secret");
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
    expect(api.setEnabled).toHaveBeenCalledWith("ws", "OPENAI_API", false);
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
    expect(chat.loginStatus).not.toHaveBeenCalled();
  });

  it("connects ChatGPT with a one-time code and loads the account when OpenAI confirms", async () => {
    api.list.mockResolvedValueOnce(view("CONNECTED"));
    const connected = view("CONNECTED");
    connected.subscription = { ...connected.subscription, status: "CONNECTED", hint: "pe…@example.com · plus" };
    api.list.mockResolvedValue(connected);
    chat.startLogin.mockImplementation(async () => {
      chat.loginStatus.mockResolvedValue(codeShown);
      return codeShown;
    });
    const client = new QueryClient();
    show(client);
    fireEvent.click(await screen.findByRole("button", { name: "Connect ChatGPT" }));
    expect(await screen.findByText("ABCD-12345")).toBeVisible();
    expect(screen.getByRole("link", { name: "Open the OpenAI sign-in page" })).toHaveAttribute("href", "https://auth.openai.com/codex/device");
    chat.loginStatus.mockResolvedValue({ ...noLogin, status: "CONNECTED" });
    await client.refetchQueries({ queryKey: ["ai"], type: "active" }).catch(() => undefined);
    expect(await screen.findByText("Connected · pe…@example.com · plus", undefined, { timeout: 5000 })).toBeVisible();
    expect(screen.queryByText("ABCD-12345")).toBeNull();
  });

  it("keeps no one-time code after leaving the screen", async () => {
    api.list.mockResolvedValue(view("CONNECTED"));
    chat.loginStatus.mockResolvedValue(codeShown);
    const client = new QueryClient();
    const { unmount } = show(client);
    expect(await screen.findByText("ABCD-12345")).toBeVisible();
    unmount();
    await waitFor(() => expect(JSON.stringify(client.getQueryCache().getAll().map(({ state }) => state.data))).not.toContain("ABCD-12345"));
  });

  it("keeps no code when the answer comes after the screen is left", async () => {
    api.list.mockResolvedValue(view("CONNECTED"));
    let answer!: (value: unknown) => void;
    chat.startLogin.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const client = new QueryClient();
    const { unmount } = show(client);
    fireEvent.click(await screen.findByRole("button", { name: "Connect ChatGPT" }));
    await waitFor(() => expect(chat.startLogin).toHaveBeenCalled());
    unmount();
    chat.loginStatus.mockClear().mockResolvedValue(codeShown);
    answer(codeShown);
    await waitFor(() => expect(client.isMutating()).toBe(0));
    const kept = [...client.getQueryCache().getAll(), ...client.getMutationCache().getAll()].map(({ state }) => state);
    expect(JSON.stringify(kept)).not.toContain("ABCD-12345");
    expect(chat.loginStatus).not.toHaveBeenCalled();
  });

  it("keeps a sign-in with its own workspace when the screen moves to another one", async () => {
    api.list.mockImplementation(async (workspaceId: string) => ({ ...view("CONNECTED"), workspaceId }));
    let answer!: (value: unknown) => void;
    chat.startLogin.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const client = new QueryClient();
    const panel = (workspaceId: string) => (
      <QueryClientProvider client={client}><AiConnectionsPanel workspaceId={workspaceId} /></QueryClientProvider>
    );
    const { rerender } = render(panel("ws"));
    fireEvent.click(await screen.findByRole("button", { name: "Connect ChatGPT" }));
    await waitFor(() => expect(chat.startLogin).toHaveBeenCalledWith("ws"));
    // The selected workspace changes while OpenAI is still preparing the code.
    chat.loginStatus.mockClear().mockImplementation(async (workspaceId: string) => (workspaceId === "ws" ? codeShown : noLogin));
    rerender(panel("other"));
    await waitFor(() => expect(chat.loginStatus).toHaveBeenCalledWith("other"));
    answer(codeShown);
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(await screen.findByRole("button", { name: "Connect ChatGPT" })).toBeEnabled();
    expect(screen.queryByText("ABCD-12345")).toBeNull();
    expect(JSON.stringify(client.getQueriesData({ queryKey: ["operations", "ai", "other"] }))).not.toContain("ABCD-12345");
    expect(chat.loginStatus).not.toHaveBeenCalledWith("ws");
  });

  it("saves what the subscription does and what happens at the limit", async () => {
    const connected = view("CONNECTED");
    connected.subscription = { ...connected.subscription, status: "CONNECTED", limitedUntil: "2026-12-22T20:00:00.000Z" };
    api.list.mockResolvedValue(connected);
    chat.update.mockResolvedValue(connected);
    show();
    expect(await screen.findByText(/The plan limit is reached/)).toBeVisible();
    fireEvent.click(screen.getByRole("checkbox", { name: "Texts, plans and checks" }));
    await waitFor(() => expect(chat.update).toHaveBeenCalledWith("ws", { useForText: false }));
    await waitFor(() => expect(screen.getByRole("radio", { name: "Stop and show the error" })).toBeEnabled());
    fireEvent.click(screen.getByRole("radio", { name: "Stop and show the error" }));
    await waitFor(() => expect(chat.update).toHaveBeenCalledWith("ws", { fallbackToApi: false }));
  });
});
