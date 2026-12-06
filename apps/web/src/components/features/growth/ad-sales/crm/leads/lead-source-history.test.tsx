import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  LeadDiscoveryConfig,
  LeadHistoryJob,
  LeadPipelineProgress,
} from "@telegram-system/shared";
import { accountApi } from "@/lib/api";
import { accountKeys } from "@/lib/query-keys";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import {
  AUTH_TOKEN_KEY,
  clearAccessToken,
  getAccessToken,
  getAccessTokenSubject,
  setAccessToken,
} from "@/lib/features/identity/auth";
import { leadKeys } from "@/lib/features/growth/lead-discovery-query";
import { leadDiscoveryApi } from "@/lib/features/growth/lead-discovery-api";
import { LeadSources } from "./lead-sources";
import { leadConfig, sourceFixture } from "./lead-fixtures.test-support";

vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ setProgress: vi.fn() }),
}));

const historyJob = (
  sourceId: string,
  status: LeadHistoryJob["status"],
): LeadHistoryJob => ({
  sourceId,
  phase: "HISTORY_COLLECTION_ONLY",
  status,
  cutoffAt: "2026-08-01T00:00:00.000Z",
  pages: 2,
  received: 100,
  coverage: "UNPROVEN",
  startedAt: "2026-11-01T00:00:00.000Z",
  completedAt: null,
  lastErrorCode: null,
});
const historyProgress = (
  collection: LeadHistoryJob | null,
): LeadPipelineProgress => ({
  collection,
  analysisEnabled: Boolean(collection),
  reconciliationPending: false,
  admittedAiOperations: 0,
  analysis: {
    waiting: 0,
    running: 0,
    completed: 0,
    needsMetadata: 0,
    needsMediaAnalysis: 0,
    failed: 0,
    unknown: 0,
    other: 0,
  },
});
const historyButton = (title: string) =>
  screen.getByRole("button", { name: `История за 90 дней: ${title}` });
const closeHistory = () =>
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Close dialog",
    }),
  );

const actor = "actor-one";
const scope = { workspaceId: "workspace-one", actorId: actor };
const fixtureToken = (id: string) =>
  `fixture.${btoa(JSON.stringify({ sub: id })).replace(/=+$/, "")}.unsigned`;
function makeClient() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryData(accountKeys.shell(), { id: actor });
  return client;
}
function tableUi(
  client: QueryClient,
  workspace = scope.workspaceId,
  config: LeadDiscoveryConfig = leadConfig,
  configActorId = actor,
) {
  return (
    <QueryClientProvider client={client}>
      <AppShellWorkspaceContext.Provider
        value={{
          workspaceId: workspace,
          availableWorkspaces: [],
          onSwitchWorkspace: async () => undefined,
        }}
      >
        <LeadSources
          actorId={configActorId}
          workspace={workspace}
          config={config}
        />
      </AppShellWorkspaceContext.Provider>
    </QueryClientProvider>
  );
}
beforeEach(() => {
  localStorage.setItem("selected-workspace-id", scope.workspaceId);
  setAccessToken(fixtureToken(actor));
  vi.spyOn(accountApi, "shell").mockImplementation(
    async () =>
      ({ id: getAccessTokenSubject(getAccessToken()) }) as Awaited<
        ReturnType<typeof accountApi.shell>
      >,
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem("selected-workspace-id");
  clearAccessToken();
});

describe("source table history", () => {
  it("loads history only for the selected source, lets a viewer inspect it, and never carries an open source into another workspace", async () => {
    const first = sourceFixture(1);
    const second = sourceFixture(2);
    const anotherWorkspace = {
      ...sourceFixture(1, "workspace-two"),
      title: "Other workspace source",
    };
    const sources = vi
      .spyOn(leadDiscoveryApi, "sources")
      .mockResolvedValueOnce({
        items: [first, second],
        hasMore: false,
        nextCursor: null,
      })
      .mockResolvedValueOnce({
        items: [anotherWorkspace],
        hasMore: false,
        nextCursor: null,
      });
    const history = vi
      .spyOn(leadDiscoveryApi, "pipelineProgress")
      .mockImplementation(async (_scope, id) =>
        historyProgress(historyJob(id, "RUNNING")),
      );
    const action = vi.spyOn(leadDiscoveryApi, "historyAction");
    const client = makeClient();
    const viewer = { ...leadConfig, canManage: false, canAnalyze: false };
    const ui = (workspace: string) => tableUi(client, workspace, viewer);
    const { rerender } = render(ui("workspace-one"));

    await screen.findByRole("heading", { name: first.title });
    expect(history).not.toHaveBeenCalled();
    fireEvent.click(historyButton(first.title));
    const firstDialog = await screen.findByRole("dialog", {
      name: "История за 90 дней",
    });
    expect(
      await within(firstDialog).findByText("Собираем историю"),
    ).toBeInTheDocument();
    expect(within(firstDialog).getByText(first.title)).toBeInTheDocument();
    expect(
      within(firstDialog).queryByRole("button", { name: "Пауза" }),
    ).not.toBeInTheDocument();
    expect(history).toHaveBeenCalledTimes(1);
    expect(history.mock.calls[0][1]).toBe(first.id);

    closeHistory();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(historyButton(second.title));
    const secondDialog = await screen.findByRole("dialog");
    expect(
      await within(secondDialog).findByText("Собираем историю"),
    ).toBeInTheDocument();
    expect(within(secondDialog).getByText(second.title)).toBeInTheDocument();
    expect(history).toHaveBeenCalledTimes(2);
    expect(history.mock.calls[1][1]).toBe(second.id);
    expect(
      client.getQueryData(leadKeys.history("workspace-one", actor, first.id)),
    ).toBeDefined();

    localStorage.setItem("selected-workspace-id", "workspace-two");
    rerender(ui("workspace-two"));
    await screen.findByRole("heading", { name: anotherWorkspace.title });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(history).toHaveBeenCalledTimes(2);
    expect(
      client.getQueryData(
        leadKeys.history("workspace-two", actor, anotherWorkspace.id),
      ),
    ).toBeUndefined();
    fireEvent.click(historyButton(anotherWorkspace.title));
    const otherDialog = await screen.findByRole("dialog");
    expect(
      await within(otherDialog).findByText("Собираем историю"),
    ).toBeInTheDocument();
    expect(
      within(otherDialog).getByText(anotherWorkspace.title),
    ).toBeInTheDocument();
    expect(history).toHaveBeenCalledTimes(3);
    expect(history.mock.calls[2][1]).toBe(anotherWorkspace.id);
    expect(action).not.toHaveBeenCalled();
    expect(sources).toHaveBeenCalledTimes(2);
  });

  it("gates start and resume on analysis permission and active connected source state", async () => {
    const connected = sourceFixture(1);
    const disconnected = { ...sourceFixture(2), accountId: null };
    const paused = { ...sourceFixture(3), monitoringState: "PAUSED" as const };
    const manual = { ...sourceFixture(4), type: "MANUAL_IMPORT" as const };
    vi.spyOn(leadDiscoveryApi, "sources").mockResolvedValue({
      items: [connected, disconnected, paused, manual],
      hasMore: false,
      nextCursor: null,
    });
    const history = vi
      .spyOn(leadDiscoveryApi, "pipelineProgress")
      .mockImplementation(async (_scope, id) =>
        historyProgress(id === paused.id ? historyJob(id, "PAUSED") : null),
      );
    const action = vi.spyOn(leadDiscoveryApi, "historyAction");
    const client = makeClient();
    const ui = (canAnalyze: boolean) =>
      tableUi(client, scope.workspaceId, { ...leadConfig, canAnalyze });
    const { rerender } = render(ui(false));
    await screen.findByRole("heading", { name: connected.title });
    expect(
      screen.queryByRole("button", {
        name: `История за 90 дней: ${manual.title}`,
      }),
    ).not.toBeInTheDocument();
    expect(history).not.toHaveBeenCalled();

    fireEvent.click(historyButton(connected.title));
    expect(
      await screen.findByRole("button", { name: "Проанализировать 90 дней" }),
    ).toBeDisabled();
    rerender(ui(true));
    expect(
      screen.getByRole("button", { name: "Проанализировать 90 дней" }),
    ).toBeEnabled();
    closeHistory();

    fireEvent.click(historyButton(disconnected.title));
    expect(
      await screen.findByRole("button", { name: "Проанализировать 90 дней" }),
    ).toBeDisabled();
    closeHistory();

    fireEvent.click(historyButton(paused.title));
    expect(
      await screen.findByRole("button", { name: "Продолжить обработку" }),
    ).toBeDisabled();
    expect(action).not.toHaveBeenCalled();
  });

  it("preserves pending history action gating when its dialog closes and reopens", async () => {
    const first = sourceFixture(1);
    const second = sourceFixture(2);
    vi.spyOn(leadDiscoveryApi, "sources").mockResolvedValue({
      items: [first, second],
      hasMore: false,
      nextCursor: null,
    });
    const history = vi
      .spyOn(leadDiscoveryApi, "pipelineProgress")
      .mockResolvedValue(historyProgress(null));
    let resolve!: (value: LeadHistoryJob) => void;
    const action = vi
      .spyOn(leadDiscoveryApi, "historyAction")
      .mockImplementation(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      );
    const client = makeClient();
    render(tableUi(client));

    await screen.findByRole("heading", { name: first.title });
    fireEvent.click(historyButton(first.title));
    fireEvent.click(
      await screen.findByRole("button", { name: "Проанализировать 90 дней" }),
    );
    await waitFor(() =>
      expect(action).toHaveBeenCalledWith(scope, first.id, "start"),
    );
    closeHistory();
    fireEvent.click(historyButton(second.title));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Проанализировать 90 дней" }),
      ).toBeEnabled(),
    );
    closeHistory();

    fireEvent.click(historyButton(first.title));
    expect(
      await screen.findByRole("button", { name: "Проанализировать 90 дней" }),
    ).toBeDisabled();
    await expect
      .poll(() => history.mock.calls.filter(([, id]) => id === first.id).length)
      .toBe(2);
    history.mockResolvedValue(historyProgress(historyJob(first.id, "RUNNING")));
    await act(async () => resolve(historyJob(first.id, "RUNNING")));
    expect(await screen.findByText("Собираем историю")).toBeInTheDocument();
    expect(action).toHaveBeenCalledTimes(1);
  });
  it("does not fetch per-row history when showing a 100-source page", async () => {
    const rows = Array.from({ length: 100 }, (_, index) =>
      sourceFixture(index + 1),
    );
    const sources = vi
      .spyOn(leadDiscoveryApi, "sources")
      .mockImplementation(async ({ limit = 20 }) => ({
        items: rows.slice(0, limit),
        hasMore: limit < rows.length,
        nextCursor: limit < rows.length ? "next" : null,
        total: rows.length,
      }));
    const history = vi
      .spyOn(leadDiscoveryApi, "pipelineProgress")
      .mockResolvedValue(historyProgress(null));
    const client = makeClient();
    render(tableUi(client));

    await screen.findByRole("heading", { name: rows[19].title });
    fireEvent.click(screen.getByRole("button", { name: "20" }));
    fireEvent.click(screen.getByRole("button", { name: "100" }));
    await screen.findByRole("heading", { name: rows[99].title });
    expect(
      screen.getAllByRole("button", { name: /История за 90 дней:/ }),
    ).toHaveLength(100);
    expect(sources).toHaveBeenCalledTimes(2);
    expect(history).not.toHaveBeenCalled();
    fireEvent.click(historyButton(rows[99].title));
    expect(
      await screen.findByText("Сбор ещё не запускался"),
    ).toBeInTheDocument();
    expect(history).toHaveBeenCalledTimes(1);
    expect(history.mock.calls[0][1]).toBe(rows[99].id);
    closeHistory();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(history).toHaveBeenCalledTimes(1);
  });
  it("aborts the old actor's in-flight progress and requires a new open for the new actor", async () => {
    const source = sourceFixture();
    vi.spyOn(leadDiscoveryApi, "sources").mockResolvedValue({
      items: [source],
      hasMore: false,
      nextCursor: null,
    });
    let resolve!: (value: LeadPipelineProgress) => void;
    const history = vi
      .spyOn(leadDiscoveryApi, "pipelineProgress")
      .mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      )
      .mockResolvedValue(historyProgress(historyJob(source.id, "PAUSED")));
    const client = makeClient();
    const { rerender } = render(tableUi(client));
    await screen.findByRole("heading", { name: source.title });
    fireEvent.click(historyButton(source.title));
    await waitFor(() => expect(history).toHaveBeenCalledTimes(1));
    const signal = history.mock.calls[0][2];

    await act(async () => setAccessToken(fixtureToken("actor-two")));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(historyButton(source.title)).toBeDisabled();
    rerender(tableUi(client, scope.workspaceId, leadConfig, "actor-two"));
    await waitFor(() => expect(historyButton(source.title)).toBeEnabled());
    expect(signal?.aborted).toBe(true);
    fireEvent.click(historyButton(source.title));
    expect(await screen.findByText("Сбор на паузе")).toBeInTheDocument();
    expect(history.mock.calls[1][0]).toEqual({
      workspaceId: scope.workspaceId,
      actorId: "actor-two",
    });
    await act(async () =>
      resolve(historyProgress(historyJob(source.id, "RUNNING"))),
    );
    expect(screen.queryByText("Собираем историю")).not.toBeInTheDocument();
    expect(
      client.getQueryData(
        leadKeys.history(scope.workspaceId, actor, source.id),
      ),
    ).toBeUndefined();
    expect(
      client.getQueryData(
        leadKeys.history(scope.workspaceId, "actor-two", source.id),
      ),
    ).toBeDefined();
  });

  it.each(["actor", "workspace"] as const)(
    "refuses a stale history action before the %s switch notification reaches React",
    async (changed) => {
      const source = sourceFixture();
      vi.spyOn(leadDiscoveryApi, "sources").mockResolvedValue({
        items: [source],
        hasMore: false,
        nextCursor: null,
      });
      vi.spyOn(leadDiscoveryApi, "pipelineProgress").mockResolvedValue(
        historyProgress(null),
      );
      const action = vi.spyOn(leadDiscoveryApi, "historyAction");
      render(tableUi(makeClient()));
      await screen.findByRole("heading", { name: source.title });
      fireEvent.click(historyButton(source.title));
      const start = await screen.findByRole("button", {
        name: "Проанализировать 90 дней",
      });
      // The browser identity changed, but the storage notification has not yet been processed.
      if (changed === "actor")
        localStorage.setItem(AUTH_TOKEN_KEY, fixtureToken("actor-two"));
      else localStorage.setItem("selected-workspace-id", "workspace-two");
      fireEvent.click(start);
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Не удалось изменить состояние сбора",
      );
      expect(action).not.toHaveBeenCalled();
    },
  );

  it("does not let an in-flight action acknowledgement invalidate another actor's progress", async () => {
    const source = sourceFixture();
    vi.spyOn(leadDiscoveryApi, "sources").mockResolvedValue({
      items: [source],
      hasMore: false,
      nextCursor: null,
    });
    const history = vi
      .spyOn(leadDiscoveryApi, "pipelineProgress")
      .mockResolvedValue(historyProgress(null));
    let resolve!: (value: LeadHistoryJob) => void;
    const action = vi
      .spyOn(leadDiscoveryApi, "historyAction")
      .mockImplementation(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      );
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { rerender } = render(tableUi(client));
    await screen.findByRole("heading", { name: source.title });
    fireEvent.click(historyButton(source.title));
    fireEvent.click(
      await screen.findByRole("button", { name: "Проанализировать 90 дней" }),
    );
    await waitFor(() =>
      expect(action).toHaveBeenCalledWith(scope, source.id, "start"),
    );
    await act(async () => setAccessToken(fixtureToken("actor-two")));
    await waitFor(() => expect(historyButton(source.title)).toBeDisabled());
    rerender(tableUi(client, scope.workspaceId, leadConfig, "actor-two"));
    await waitFor(() => expect(historyButton(source.title)).toBeEnabled());
    fireEvent.click(historyButton(source.title));
    expect(
      await screen.findByRole("button", { name: "Проанализировать 90 дней" }),
    ).toBeEnabled();
    expect(history).toHaveBeenCalledTimes(2);
    await act(async () => resolve(historyJob(source.id, "RUNNING")));
    expect(invalidate).not.toHaveBeenCalled();
    expect(history).toHaveBeenCalledTimes(2);
  });
  it("aborts an in-flight progress read when the workspace changes, even with the same source id", async () => {
    const oldSource = sourceFixture();
    const nextScope = { workspaceId: "workspace-two", actorId: actor };
    const nextSource = {
      ...sourceFixture(1, nextScope.workspaceId),
      title: "Next workspace source",
    };
    vi.spyOn(leadDiscoveryApi, "sources")
      .mockResolvedValueOnce({
        items: [oldSource],
        hasMore: false,
        nextCursor: null,
      })
      .mockResolvedValueOnce({
        items: [nextSource],
        hasMore: false,
        nextCursor: null,
      });
    let resolve!: (value: LeadPipelineProgress) => void;
    const history = vi
      .spyOn(leadDiscoveryApi, "pipelineProgress")
      .mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      )
      .mockResolvedValue(historyProgress(historyJob(nextSource.id, "PAUSED")));
    const client = makeClient();
    const { rerender } = render(tableUi(client));
    await screen.findByRole("heading", { name: oldSource.title });
    fireEvent.click(historyButton(oldSource.title));
    await waitFor(() => expect(history).toHaveBeenCalledTimes(1));
    const signal = history.mock.calls[0][2];

    localStorage.setItem("selected-workspace-id", nextScope.workspaceId);
    rerender(tableUi(client, nextScope.workspaceId));
    await screen.findByRole("heading", { name: nextSource.title });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(signal?.aborted).toBe(true);
    expect(history).toHaveBeenCalledTimes(1);
    fireEvent.click(historyButton(nextSource.title));
    expect(await screen.findByText("Сбор на паузе")).toBeInTheDocument();
    expect(history.mock.calls[1][0]).toEqual(nextScope);
    await act(async () =>
      resolve(historyProgress(historyJob(oldSource.id, "RUNNING"))),
    );
    expect(screen.queryByText("Собираем историю")).not.toBeInTheDocument();
    expect(
      client.getQueryData(
        leadKeys.history(scope.workspaceId, actor, oldSource.id),
      ),
    ).toBeUndefined();
    expect(
      client.getQueryData(
        leadKeys.history(nextScope.workspaceId, actor, nextSource.id),
      ),
    ).toBeDefined();
  });
});
