import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramMixedChannelImportOperation } from "@telegram-system/shared";
import { PrivateChannelImportRequestError } from "@/lib/features/telegram/telegram-private-channel-import-api";
import { accountKeys } from "@/lib/query-keys";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import { renderWithI18n } from "@/test/render-with-i18n";
import { ImportChannelModal } from "./telegram-channels-import-modal";

const api = vi.hoisted(() => ({
  listPublicChannelImports: vi.fn(),
  listMixedChannelImports: vi.fn(),
  getMixedChannelImport: vi.fn(),
  admitMixedChannelImport: vi.fn(),
  cancelMixedChannelImport: vi.fn(),
  checkPrivateChannelImport: vi.fn(),
}));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  telegramChannelsApi: api,
}));
const scope = { workspaceId: "workspace-1", actorId: "actor-1" };
const time = "2026-12-08T00:00:00Z";
const pending: TelegramMixedChannelImportOperation = {
  id: "mixed-1",
  status: "PENDING",
  total: 2,
  completed: 0,
  canCancel: true,
  createdAt: time,
  updatedAt: time,
  publicImport: {
    id: "public-1",
    status: "PENDING",
    total: 1,
    completed: 0,
    items: [],
    createdAt: time,
    updatedAt: time,
  },
  privateImports: [
    {
      id: "private-1",
      index: 2,
      status: "PENDING",
      canCancel: true,
      createdAt: time,
      updatedAt: time,
    },
  ],
};
const label =
  "Public usernames, channel titles and private invite links, one per line";
const fixtureInvite = "Synthetic_Private_Invite";
const raw = `https://t.me/Public_Fixture\nhttps://telegram.me/joinchat/${fixtureInvite}`;
const canonical = ["@public_fixture", `https://t.me/+${fixtureInvite}`];

function renderImport() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryData(accountKeys.shell(), { id: scope.actorId });
  const view = renderWithI18n(
    <QueryClientProvider client={client}>
      <AppShellWorkspaceContext.Provider
        value={{
          workspaceId: scope.workspaceId,
          availableWorkspaces: [],
          onSwitchWorkspace: async () => undefined,
        }}
      >
        <ImportChannelModal open onClose={vi.fn()} />
      </AppShellWorkspaceContext.Provider>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Mixed batch" }));
  return { ...view, client };
}

function submit(value = raw) {
  fireEvent.change(screen.getByRole("textbox", { name: label }), {
    target: { value },
  });
  fireEvent.click(screen.getByRole("button", { name: "Start batch import" }));
}

describe("Mixed channel import", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    api.listPublicChannelImports.mockResolvedValue([]);
    api.listMixedChannelImports.mockResolvedValue([]);
    api.admitMixedChannelImport.mockResolvedValue(pending);
  });

  it("reuses an uncertain mixed command after remount without retaining private credentials in storage or the query cache", async () => {
    api.admitMixedChannelImport.mockRejectedValueOnce(
      new PrivateChannelImportRequestError(503),
    );
    const first = renderImport();
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not confirm the action",
    );
    expect(api.admitMixedChannelImport).toHaveBeenCalledWith(
      scope,
      expect.objectContaining({ inputs: canonical }),
    );
    const commandId =
      api.admitMixedChannelImport.mock.calls[0][1].clientCommandId;
    const persisted = JSON.stringify({
      local: Object.entries(localStorage),
      session: Object.entries(sessionStorage),
      mutations: first.client
        .getMutationCache()
        .getAll()
        .map((item) => item.state.variables),
    });
    expect(persisted).not.toContain(fixtureInvite);
    first.unmount();
    renderImport();
    submit(canonical.join("\n"));
    expect(await screen.findByText("Private invite 2 · Queued")).toBeVisible();
    expect(api.admitMixedChannelImport).toHaveBeenLastCalledWith(scope, {
      inputs: canonical,
      clientCommandId: commandId,
    });
  });

  it("restores completed public channels and checks a private approval without another admission", async () => {
    const waiting: TelegramMixedChannelImportOperation = {
      ...pending,
      status: "RUNNING",
      completed: 1,
      canCancel: false,
      publicImport: {
        ...pending.publicImport!,
        status: "SUCCESS",
        completed: 1,
        items: [
          {
            input: "@public_fixture",
            status: "IMPORTED",
            channelId: "public-channel",
          },
        ],
      },
      privateImports: [
        {
          ...pending.privateImports[0],
          status: "AWAITING_APPROVAL",
          canCancel: false,
        },
      ],
    };
    api.listMixedChannelImports.mockResolvedValue([waiting]);
    api.checkPrivateChannelImport.mockResolvedValue({
      ...waiting.privateImports[0],
      status: "PENDING",
    });
    api.getMixedChannelImport.mockResolvedValue({
      ...waiting,
      status: "SUCCESS",
      completed: 2,
      updatedAt: "2026-12-08T00:01:00Z",
      privateImports: [
        {
          ...waiting.privateImports[0],
          status: "SUCCESS",
          channelId: "private-channel",
        },
      ],
    });
    renderImport();
    expect(
      await screen.findByRole("link", { name: "Open @public_fixture" }),
    ).toHaveAttribute("href", "/telegram/channels/public-channel");
    expect(
      screen.getByText("Private invite 2 · Waiting for approval"),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Cancel batch import" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Check access" }));
    expect(
      await screen.findByRole("link", { name: "Open channel" }),
    ).toHaveAttribute("href", "/telegram/channels/private-channel");
    await waitFor(() =>
      expect(api.checkPrivateChannelImport).toHaveBeenCalledWith(
        scope,
        "private-1",
      ),
    );
    expect(api.admitMixedChannelImport).not.toHaveBeenCalled();
  });
});
