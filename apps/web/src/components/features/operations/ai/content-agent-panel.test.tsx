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
