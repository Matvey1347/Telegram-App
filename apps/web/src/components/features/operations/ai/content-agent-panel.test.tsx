import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ContentAgentPanel } from "./content-agent-panel";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  advise: vi.fn(),
  checkDraft: vi.fn(),
  generateDraft: vi.fn(),
}));
vi.mock("@/lib/api", () => ({ telegramChannelsApi: { list: mocks.list } }));
vi.mock("@/lib/features/operations/ai-api", () => ({
  contentAgentApi: {
    advise: mocks.advise,
    checkDraft: mocks.checkDraft,
    generateDraft: mocks.generateDraft,
  },
}));

function mount(canManage = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ContentAgentPanel canManage={canManage} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.list.mockResolvedValue([{ id: "c1", title: "Main" }]);
});

describe("ContentAgentPanel", () => {
  it("does not load channels without the AI management permission", () => {
    mount(false);
    expect(mocks.list).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("keeps plan and draft checks disabled until a channel is chosen", () => {
    mount();
    expect(
      (screen.getByRole("button", { name: "Get plan" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Check draft" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("shows draft check errors returned by the agent", async () => {
    mocks.checkDraft.mockResolvedValue({
      check: {
        ok: false,
        issues: [
          { code: "EMPTY_TEXT", severity: "error", message: "Text is empty" },
        ],
      },
    });
    mount();
    await waitFor(() => expect(mocks.list).toHaveBeenCalled());
    fireEvent.click(
      screen.getByRole("button", { expanded: false, name: /Channel|—/ }),
    );
    fireEvent.click(await screen.findByRole("option", { name: "Main" }));
    fireEvent.click(screen.getByRole("button", { name: "Check draft" }));
    await waitFor(() => expect(screen.getByText("Text is empty")).toBeTruthy());
    expect(mocks.checkDraft).toHaveBeenCalledWith({
      telegramChannelId: "c1",
      text: "",
      hasMedia: false,
    });
  });
});

describe("ContentAgentPanel stale answers", () => {
  it("drops a check result when the draft changed while it was running", async () => {
    let resolve!: (value: unknown) => void;
    mocks.checkDraft.mockReturnValue(new Promise((r) => (resolve = r)));
    mount();
    await waitFor(() => expect(mocks.list).toHaveBeenCalled());
    fireEvent.click(
      screen.getByRole("button", { expanded: false, name: /Channel|—/ }),
    );
    fireEvent.click(await screen.findByRole("option", { name: "Main" }));
    fireEvent.click(screen.getByRole("button", { name: "Check draft" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Draft" }), {
      target: { value: "new" },
    });
    resolve({
      check: {
        ok: false,
        issues: [{ code: "X", severity: "error", message: "Old result" }],
      },
    });
    await waitFor(() => expect(mocks.checkDraft).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText("Old result")).toBeNull();
  });
});

async function pickMain() {
  await waitFor(() => expect(mocks.list).toHaveBeenCalled());
  fireEvent.click(
    screen.getByRole("button", { expanded: false, name: /Channel|—/ }),
  );
  fireEvent.click(await screen.findByRole("option", { name: "Main" }));
}

describe("ContentAgentPanel review regressions", () => {
  it("drops a generated draft when the topic changed while it ran", async () => {
    let resolve!: (value: unknown) => void;
    mocks.generateDraft.mockReturnValue(new Promise((r) => (resolve = r)));
    mount();
    await pickMain();
    const topic = screen.getByRole("textbox", { name: "Topic" });
    fireEvent.change(topic, { target: { value: "A" } });
    fireEvent.click(screen.getByRole("button", { name: "Generate draft" }));
    fireEvent.change(topic, { target: { value: "B" } });
    resolve({ draft: "draft for A", check: { ok: true, issues: [] } });
    await new Promise((r) => setTimeout(r, 20));
    expect(
      (screen.getByRole("textbox", { name: "Draft" }) as HTMLTextAreaElement)
        .value,
    ).toBe("");
  });

  it("drops an old plan when the channel went A to B to A", async () => {
    let resolve!: (value: unknown) => void;
    mocks.list.mockResolvedValue([
      { id: "c1", title: "Main" },
      { id: "c2", title: "Other" },
    ]);
    mocks.advise.mockReturnValue(new Promise((r) => (resolve = r)));
    mount();
    await pickMain();
    fireEvent.click(screen.getByRole("button", { name: "Get plan" }));
    for (const name of ["Other", "Main"]) {
      fireEvent.click(
        document.querySelector('[aria-haspopup="listbox"]') as HTMLElement,
      );
      fireEvent.click(await screen.findByRole("option", { name }));
    }
    resolve({
      plan: { bestHoursUtc: [9], preferMedia: false, retentionAlert: false },
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/9:00/)).toBeNull();
  });

  it("shows a retry when channels fail to load", async () => {
    mocks.list.mockRejectedValue(new Error("x"));
    mount();
    expect(
      await screen.findByText(/Channels could not be loaded/),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("falls back to the server message for unknown issue codes", async () => {
    mocks.checkDraft.mockResolvedValue({
      check: {
        ok: true,
        issues: [{ code: "NEW", severity: "warning", message: "Server text" }],
      },
    });
    mount();
    await pickMain();
    fireEvent.click(screen.getByRole("button", { name: "Check draft" }));
    expect(await screen.findByText("Server text")).toBeTruthy();
  });
});

describe("ContentAgentPanel plan vs other requests", () => {
  it("keeps the plan when a check runs while the plan is loading", async () => {
    let resolve!: (value: unknown) => void;
    mocks.advise.mockReturnValue(new Promise((r) => (resolve = r)));
    mocks.checkDraft.mockResolvedValue({ check: { ok: true, issues: [] } });
    mount();
    await pickMain();
    fireEvent.click(screen.getByRole("button", { name: "Get plan" }));
    fireEvent.click(screen.getByRole("button", { name: "Check draft" }));
    await waitFor(() => expect(mocks.checkDraft).toHaveBeenCalled());
    resolve({
      plan: { bestHoursUtc: [9], preferMedia: false, retentionAlert: false },
    });
    expect(await screen.findByText(/9:00/)).toBeTruthy();
  });
});
