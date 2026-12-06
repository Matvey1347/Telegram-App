import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MutualPromotionActivationOperation } from "@telegram-system/shared";
import { accountApi } from "@/lib/api";
import { mutualPromotionActivationApi as api } from "@/lib/features/growth/mutual-promotion-activation-api";
import {
  clearAccessToken,
  getAccessToken,
  getAccessTokenSubject,
  setAccessToken,
} from "@/lib/features/identity/auth";
import {
  accountKeys,
  mutualPromotionFolderKeys,
  telegramPublicationScheduleKeys,
} from "@/lib/query-keys";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import { renderWithI18n } from "@/test/render-with-i18n";
import { FolderActivationHistoryControl } from "./folder-activation-history";
import type { FolderActivationSelection } from "./use-folder-activation";

const scope = { workspaceId: "workspace-1", actorId: "actor-1" };
const receipt: MutualPromotionActivationOperation = {
  id: crypto.randomUUID(),
  folderId: "folder-1",
  folderTitle: "Winter folder",
  acceptedAt: "2026-12-06T09:00:00Z",
  status: "SCHEDULED",
  total: 5,
  scheduled: 2,
  published: 0,
  pending: 3,
  verificationPending: 0,
  failed: 0,
  deleted: 0,
  skipped: 0,
};
const verify = { ...receipt, pending: 0, scheduled: 4, verificationPending: 1 };
function signIn(actorId: string) {
  setAccessToken(
    `fixture.${btoa(JSON.stringify({ sub: actorId })).replace(/=+$/, "")}.unsigned`,
  );
}
function renderWorkspace(selection: FolderActivationSelection | null) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(accountKeys.shell(), { id: scope.actorId });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const onClose = vi.fn();
  const content = (
    workspaceId: string,
    entry: FolderActivationSelection | null,
  ) => (
    <QueryClientProvider client={client}>
      <AppShellWorkspaceContext.Provider
        value={{
          workspaceId,
          availableWorkspaces: [],
          onSwitchWorkspace: async () => undefined,
        }}
      >
        <FolderActivationHistoryControl selection={entry} onClose={onClose} />
      </AppShellWorkspaceContext.Provider>
    </QueryClientProvider>
  );
  const view = renderWithI18n(content(scope.workspaceId, selection));
  return {
    client,
    invalidate,
    show: (workspaceId: string, entry: FolderActivationSelection | null) =>
      view.rerender(content(workspaceId, entry)),
  };
}

describe("Folder activation receipt history", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("selected-workspace-id", scope.workspaceId);
    signIn(scope.actorId);
    vi.spyOn(accountApi, "shell").mockImplementation(
      async () =>
        ({ id: getAccessTokenSubject(getAccessToken()) }) as Awaited<
          ReturnType<typeof accountApi.shell>
        >,
    );
    vi.spyOn(api, "history").mockResolvedValue([receipt]);
    vi.spyOn(api, "detail").mockResolvedValue(verify);
    vi.spyOn(api, "start");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    clearAccessToken();
    localStorage.clear();
  });

  it("loads history only when opened and shows a partial result instead of a fake success", async () => {
    renderWorkspace(null);
    expect(api.history).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Folder activation history" }),
    );
    expect(
      await screen.findByText(/Some Telegram deliveries require verification/),
    ).toBeVisible();
    expect(api.history).toHaveBeenCalledTimes(1);
    expect(api.detail).toHaveBeenCalledWith(
      scope,
      receipt.id,
      expect.any(AbortSignal),
    );
    expect(api.start).not.toHaveBeenCalled();
  });

  it("polls one selected pending receipt only while visible and stops at verification", async () => {
    vi.mocked(api.detail)
      .mockResolvedValueOnce(receipt)
      .mockResolvedValueOnce(receipt);
    vi.useFakeTimers();
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("visible");
    try {
      const view = renderWorkspace({ scope, operationId: receipt.id });
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(
        screen.getByText("Preparation continues in the background."),
      ).toBeVisible();
      await act(async () => vi.advanceTimersByTimeAsync(2505));
      expect(api.detail).toHaveBeenCalledTimes(2);
      visibility.mockReturnValue("hidden");
      fireEvent(document, new Event("visibilitychange"));
      await act(async () => vi.advanceTimersByTimeAsync(10000));
      expect(api.detail).toHaveBeenCalledTimes(2);
      visibility.mockReturnValue("visible");
      fireEvent(document, new Event("visibilitychange"));
      await act(async () => vi.advanceTimersByTimeAsync(2505));
      expect(
        screen.getByText(/Some Telegram deliveries require verification/),
      ).toBeVisible();
      const reads = vi.mocked(api.detail).mock.calls.length;
      await act(async () => vi.advanceTimersByTimeAsync(120000));
      expect(api.detail).toHaveBeenCalledTimes(reads);
      expect(view.invalidate).toHaveBeenCalledWith({
        queryKey: mutualPromotionFolderKeys.detail(receipt.folderId),
        exact: true,
      });
      expect(view.invalidate).toHaveBeenCalledWith({
        queryKey: telegramPublicationScheduleKeys.calendarRoot(),
      });
      expect(api.start).not.toHaveBeenCalled();
    } finally {
      visibility.mockRestore();
      vi.useRealTimers();
    }
  });

  it("does not show an old actor's delayed receipt after account switch", async () => {
    let resolve!: (value: MutualPromotionActivationOperation) => void;
    vi.mocked(api.detail).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const view = renderWorkspace({ scope, operationId: receipt.id });
    await waitFor(() => expect(api.detail).toHaveBeenCalledOnce());
    await act(async () => {
      signIn("actor-2");
      resolve(receipt);
    });
    expect(
      screen.queryByRole("dialog", { name: "Folder activation history" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(receipt.folderTitle)).not.toBeInTheDocument();
    await waitFor(() =>
      expect(view.client.getQueryData(accountKeys.shell())).toMatchObject({
        id: "actor-2",
      }),
    );
  });
});
