import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { AxiosError } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramNativeRescheduleOperation } from "@telegram-system/shared";
import type { TelegramManagedPost } from "@/lib/api-types/telegram/telegram-posts";
import { accountKeys, telegramPostKeys } from "@/lib/query-keys";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import { renderWithI18n } from "@/test/render-with-i18n";
import { useNativeReschedule } from "./use-native-reschedule";
import { NativeRescheduleStatus } from "./native-reschedule-status";

const { get, post, scopeGuard } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  scopeGuard: vi.fn(),
}));
vi.mock("@/lib/http/api-client", async (original) => ({
  ...(await original<typeof import("@/lib/http/api-client")>()),
  api: { get, post },
  assertActiveRequestScope: scopeGuard,
}));
vi.mock("@/lib/features/identity/auth", async (original) => ({
  ...(await original<typeof import("@/lib/features/identity/auth")>()),
  getAccessToken: () => "fixture",
  getAccessTokenSubject: () => "actor",
}));

const scope = { workspaceId: "workspace", actorId: "actor" };
const original = {
  id: "post",
  telegramChannelId: "channel",
  workspaceId: "workspace",
  scheduleMode: "TELEGRAM_NATIVE",
  scheduledAt: "2027-01-01T17:10:00.000Z",
  updatedAt: "2026-12-08T00:00:00.000Z",
} as TelegramManagedPost;
const target = "2027-01-01T09:10:00.000Z";
const command = {
  originalScheduledAt: original.scheduledAt!,
  scheduledAt: target,
  expectedRevision: original.updatedAt,
};
const path = "/telegram-channels/channel/managed-posts/post";
const pending: TelegramNativeRescheduleOperation = {
  ...command,
  clientCommandId: "1234567890123:fixture",
  id: "operation",
  postId: "post",
  channelId: "channel",
  status: "PENDING",
  acceptedAt: original.updatedAt,
  updatedAt: original.updatedAt,
  originalMessageIds: ["101"],
  resultMessageIds: [],
  canCancel: true,
};
const success = {
  ...pending,
  status: "SUCCESS" as const,
  updatedAt: "2026-12-08T00:01:00.000Z",
  resultRevision: "2026-12-08T00:01:00.000Z",
  resultMessageIds: ["102"],
  canCancel: false,
};
const saved = {
  ...original,
  scheduledAt: target,
  updatedAt: success.resultRevision,
};

function Harness({ open = true }: { open?: boolean }) {
  const [editing, setEditing] = useState<TelegramManagedPost | null>(original);
  const job = useNativeReschedule(open, "channel", { editing, setEditing });
  return (
    <>
      <button
        disabled={job.blocked || job.busy}
        onClick={() => {
          void job.admit(command).catch(() => undefined);
        }}
      >
        Move
      </button>
      <NativeRescheduleStatus job={job} timezone="Europe/Warsaw" />
      <output>{editing?.scheduledAt}</output>
    </>
  );
}

function renderEditor() {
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
        <Harness />
      </AppShellWorkspaceContext.Provider>
    </QueryClientProvider>,
  );
  return { ...view, client };
}

describe("Native reschedule operation", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("restores an accepted losing-response operation after remount and refreshes the canonical schedule without another admission", async () => {
    let receipt: TelegramNativeRescheduleOperation | undefined;
    get.mockImplementation(async (url: string) => ({
      data:
        url === `${path}/native-reschedule`
          ? receipt
            ? [receipt]
            : []
          : url === path
            ? saved
            : receipt,
    }));
    post.mockImplementationOnce(async (_url, input) => {
      receipt = { ...pending, clientCommandId: input.clientCommandId };
      throw new AxiosError("lost response");
    });
    const first = renderEditor();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Move" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(receipt).toBeDefined());
    first.unmount();
    receipt = { ...success, clientCommandId: receipt!.clientCommandId };
    const second = renderEditor();
    expect(await screen.findByText("Reschedule confirmed")).toBeVisible();
    await waitFor(() => expect(screen.getByText(target)).toBeVisible());
    expect(get).toHaveBeenCalledWith(
      path,
      expect.objectContaining({ expectedScope: scope }),
    );
    expect(
      second.client.getQueryData(
        telegramPostKeys.managedDetail("channel", "post"),
      ),
    ).toEqual(saved);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("blocks a new edit while the existing remote result awaits reconciliation", async () => {
    const unknown = { ...pending, status: "UNKNOWN", canCancel: false };
    get.mockImplementation(async (url: string) => ({
      data: url === `${path}/native-reschedule` ? [unknown] : unknown,
    }));
    renderEditor();
    expect(
      await screen.findByText("Telegram confirmation required"),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Move" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Check status" }));
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(
        `${path}/native-reschedule/operation`,
        expect.objectContaining({ expectedScope: scope }),
      ),
    );
    expect(post).not.toHaveBeenCalled();
  });
});
