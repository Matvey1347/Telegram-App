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
  LeadHistoryCommandReceipt,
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
import {
  controlsFixture,
  receiptFixture,
} from "./lead-history-command.test-support";
import { readLeadHistoryCommand } from "./lead-history-command-store";
import { leadConfig, sourceFixture } from "./lead-fixtures.test-support";

vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ setProgress: vi.fn() }),
}));

const historyJob = (
  sourceId: string,
  status: LeadHistoryJob["status"],
): LeadHistoryJob => ({
  sourceId,
  generationId: "generation-1",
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
): LeadPipelineProgress => {
  const result: LeadPipelineProgress = {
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
  };
  return { ...result, controls: controlsFixture(result) };
};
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
function httpFailure(status: number) {
  return Object.assign(new Error("fixture HTTP failure"), {
    isAxiosError: true,
    response: { status },
  });
}
const pendingNotice = "Команда ожидает подтверждения";
const startLabel = "Проанализировать 90 дней";
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.spyOn(leadDiscoveryApi, "listRefresh").mockResolvedValue([]);
  vi.spyOn(leadDiscoveryApi, "historyCommands").mockResolvedValue([]);
  vi.spyOn(leadDiscoveryApi, "historyCommandReceipt");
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
  sessionStorage.clear();
  vi.restoreAllMocks();
  localStorage.clear();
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
    const action = vi.spyOn(leadDiscoveryApi, "admitHistoryCommand");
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
    const action = vi.spyOn(leadDiscoveryApi, "admitHistoryCommand");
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
    let resolve!: (value: LeadHistoryCommandReceipt) => void;
    const action = vi
      .spyOn(leadDiscoveryApi, "admitHistoryCommand")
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
      expect(action).toHaveBeenCalledWith(
        scope,
        first.id,
        expect.objectContaining({ kind: "START", expectedGenerationId: null }),
      ),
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
    await act(async () =>
      resolve(receiptFixture(first.id, action.mock.calls[0][2])),
    );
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
      const action = vi.spyOn(leadDiscoveryApi, "admitHistoryCommand");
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
        "Не удалось безопасно сохранить или подтвердить команду",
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
    let resolve!: (value: LeadHistoryCommandReceipt) => void;
    const action = vi
      .spyOn(leadDiscoveryApi, "admitHistoryCommand")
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
      expect(action).toHaveBeenCalledWith(
        scope,
        source.id,
        expect.objectContaining({ kind: "START", expectedGenerationId: null }),
      ),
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
    await act(async () =>
      resolve(receiptFixture(source.id, action.mock.calls[0][2])),
    );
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
  it("persists UUID before a lost 503, then reconciles the exact accepted receipt across a full client reload without another POST", async () => {
    const source = sourceFixture();
    vi.spyOn(leadDiscoveryApi, "sources").mockResolvedValue({
      items: [source],
      hasMore: false,
      nextCursor: null,
    });
    const progress = vi
      .spyOn(leadDiscoveryApi, "pipelineProgress")
      .mockResolvedValue(historyProgress(null));
    let receipt!: LeadHistoryCommandReceipt;
    const action = vi
      .spyOn(leadDiscoveryApi, "admitHistoryCommand")
      .mockImplementation(async (_scope, id, input) => {
        expect(readLeadHistoryCommand(scope, source.id)).toEqual(input);
        receipt = receiptFixture(id, input);
        throw httpFailure(503);
      });
    let release!: (value: LeadHistoryCommandReceipt) => void;
    const verify = vi
      .mocked(leadDiscoveryApi.historyCommandReceipt)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      );
    const first = render(tableUi(makeClient()));
    await screen.findByRole("heading", { name: source.title });
    fireEvent.click(historyButton(source.title));
    fireEvent.click(await screen.findByRole("button", { name: startLabel }));
    await waitFor(() => expect(verify).toHaveBeenCalledTimes(1));
    const original = action.mock.calls[0][2];
    expect(original.clientCommandId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(verify).toHaveBeenCalledWith(
      scope,
      source.id,
      original.clientCommandId,
      expect.any(AbortSignal),
    );
    expect(readLeadHistoryCommand(scope, source.id)).toEqual(original);
    const oldSignal = verify.mock.calls[0][3];
    first.unmount();
    sessionStorage.clear();
    expect(oldSignal?.aborted).toBe(true);
    progress.mockResolvedValue(
      historyProgress({
        ...historyJob(source.id, "RUNNING"),
        generationId: receipt.generationId,
      }),
    );
    verify.mockResolvedValue(receipt);
    render(tableUi(makeClient()));
    await screen.findByRole("heading", { name: source.title });
    fireEvent.click(historyButton(source.title));
    expect(
      await screen.findByText(
        "Принято; результат выполнения не подтверждён этой квитанцией.",
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(readLeadHistoryCommand(scope, source.id)).toBeNull(),
    );
    expect(
      screen.getByText("Получено из Telegram: 100 · Страниц: 2"),
    ).toBeInTheDocument();
    expect(screen.getByText("Получено при приёме: 0")).toBeInTheDocument();
    expect(verify).toHaveBeenLastCalledWith(
      scope,
      source.id,
      original.clientCommandId,
      expect.any(AbortSignal),
    );
    await act(async () => release(receipt));
    expect(action).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByText(new RegExp(pendingNotice)),
    ).not.toBeInTheDocument();
  });

  it("does not resend on missing receipt until an explicit same-UUID retry; intentional later start creates a new generation-fenced command", async () => {
    const source = sourceFixture();
    vi.spyOn(leadDiscoveryApi, "sources").mockResolvedValue({
      items: [source],
      hasMore: false,
      nextCursor: null,
    });
    const progress = vi
      .spyOn(leadDiscoveryApi, "pipelineProgress")
      .mockResolvedValue(historyProgress(null));
    vi.mocked(leadDiscoveryApi.historyCommandReceipt).mockRejectedValue(
      httpFailure(404),
    );
    let accepted!: LeadHistoryCommandReceipt;
    const action = vi
      .spyOn(leadDiscoveryApi, "admitHistoryCommand")
      .mockRejectedValueOnce(httpFailure(503))
      .mockImplementation(async (_scope, id, input) => {
        expect(readLeadHistoryCommand(scope, source.id)).toEqual(input);
        accepted = receiptFixture(id, input);
        progress.mockResolvedValue(
          historyProgress({
            ...historyJob(id, "COMPLETED"),
            generationId: accepted.generationId,
          }),
        );
        return accepted;
      });
    render(tableUi(makeClient()));
    await screen.findByRole("heading", { name: source.title });
    fireEvent.click(historyButton(source.title));
    fireEvent.click(await screen.findByRole("button", { name: startLabel }));
    const retry = await screen.findByRole("button", {
      name: "Повторить ту же команду",
    });
    expect(action).toHaveBeenCalledTimes(1);
    const original = action.mock.calls[0][2];
    expect(readLeadHistoryCommand(scope, source.id)).toEqual(original);
    expect(screen.getByRole("button", { name: startLabel })).toBeDisabled();
    expect(screen.getByText(/Квитанция пока не найдена/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Снять устаревшую команду" }),
    ).not.toBeInTheDocument();
    fireEvent.click(retry);
    await waitFor(() =>
      expect(readLeadHistoryCommand(scope, source.id)).toBeNull(),
    );
    expect(action).toHaveBeenCalledTimes(2);
    expect(action.mock.calls[1][2]).toEqual(original);

    const firstGeneration = accepted.generationId;
    fireEvent.click(
      await screen.findByRole("button", { name: "Повторить сбор" }),
    );
    await waitFor(() => expect(action).toHaveBeenCalledTimes(3));
    expect(action.mock.calls[2][2]).toMatchObject({
      kind: "START",
      expectedGenerationId: firstGeneration,
    });
    expect(action.mock.calls[2][2].clientCommandId).not.toBe(
      original.clientCommandId,
    );
    await waitFor(() =>
      expect(readLeadHistoryCommand(scope, source.id)).toBeNull(),
    );
  });

  it.each(["actor", "workspace"] as const)(
    "never reads or resends an unresolved command in a different %s",
    async (changed) => {
      const source = sourceFixture();
      const otherScope =
        changed === "actor"
          ? { ...scope, actorId: "actor-two" }
          : { ...scope, workspaceId: "workspace-two" };
      const otherSource = { ...source, workspaceId: otherScope.workspaceId };
      vi.spyOn(leadDiscoveryApi, "sources").mockImplementation(async () => ({
        items: [
          localStorage.getItem("selected-workspace-id") === scope.workspaceId
            ? source
            : otherSource,
        ],
        hasMore: false,
        nextCursor: null,
      }));
      vi.spyOn(leadDiscoveryApi, "pipelineProgress").mockResolvedValue(
        historyProgress(null),
      );
      const verification = vi
        .mocked(leadDiscoveryApi.historyCommandReceipt)
        .mockRejectedValue(httpFailure(404));
      const action = vi
        .spyOn(leadDiscoveryApi, "admitHistoryCommand")
        .mockRejectedValue(httpFailure(503));
      const client = makeClient();
      const { rerender } = render(tableUi(client));
      await screen.findByRole("heading", { name: source.title });
      fireEvent.click(historyButton(source.title));
      fireEvent.click(await screen.findByRole("button", { name: startLabel }));
      await screen.findByRole("button", { name: "Повторить ту же команду" });
      const original = action.mock.calls[0][2];
      if (changed === "actor")
        await act(async () => setAccessToken(fixtureToken(otherScope.actorId)));
      else
        localStorage.setItem("selected-workspace-id", otherScope.workspaceId);
      rerender(
        tableUi(client, otherScope.workspaceId, leadConfig, otherScope.actorId),
      );
      await waitFor(() => expect(historyButton(source.title)).toBeEnabled());
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      fireEvent.click(historyButton(source.title));
      expect(
        await screen.findByRole("button", { name: startLabel }),
      ).toBeEnabled();
      expect(
        screen.queryByText(new RegExp(pendingNotice)),
      ).not.toBeInTheDocument();
      expect(readLeadHistoryCommand(otherScope, source.id)).toBeNull();
      expect(readLeadHistoryCommand(scope, source.id)).toEqual(original);
      expect(verification).toHaveBeenCalledTimes(1);
      expect(action).toHaveBeenCalledTimes(1);
    },
  );

  it("does not dispatch if the browser cannot persist the command identity", async () => {
    const source = sourceFixture();
    vi.spyOn(leadDiscoveryApi, "sources").mockResolvedValue({
      items: [source],
      hasMore: false,
      nextCursor: null,
    });
    vi.spyOn(leadDiscoveryApi, "pipelineProgress").mockResolvedValue(
      historyProgress(null),
    );
    const action = vi.spyOn(leadDiscoveryApi, "admitHistoryCommand");
    render(tableUi(makeClient()));
    await screen.findByRole("heading", { name: source.title });
    fireEvent.click(historyButton(source.title));
    const start = await screen.findByRole("button", { name: startLabel });
    const originalSet = Storage.prototype.setItem;
    const storage = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(function (this: Storage, key, value) {
        if (key.startsWith("lead-history-command-v1:"))
          throw new Error("fixture storage unavailable");
        originalSet.call(this, key, value);
      });
    try {
      fireEvent.click(start);
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Не удалось безопасно сохранить или подтвердить команду",
      );
      expect(action).not.toHaveBeenCalled();
      expect(readLeadHistoryCommand(scope, source.id)).toBeNull();
    } finally {
      storage.mockRestore();
    }
  });

  it("does not permit legacy actions when server controls are missing", async () => {
    const source = sourceFixture();
    vi.spyOn(leadDiscoveryApi, "sources").mockResolvedValue({
      items: [source],
      hasMore: false,
      nextCursor: null,
    });
    vi.spyOn(leadDiscoveryApi, "pipelineProgress").mockResolvedValue({
      ...historyProgress(null),
      controls: undefined,
    });
    const action = vi.spyOn(leadDiscoveryApi, "admitHistoryCommand");
    render(tableUi(makeClient()));
    await screen.findByRole("heading", { name: source.title });
    fireEvent.click(historyButton(source.title));
    expect(
      await screen.findByText(/сервер не подтвердил допустимые команды/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: startLabel }),
    ).not.toBeInTheDocument();
    expect(action).not.toHaveBeenCalled();
  });
  it("dismisses a missing obsolete command only after explicit action and fresh generation proof; a later start is intentional", async () => {
    const source = sourceFixture();
    vi.spyOn(leadDiscoveryApi, "sources").mockResolvedValue({
      items: [source],
      hasMore: false,
      nextCursor: null,
    });
    const progress = vi
      .spyOn(leadDiscoveryApi, "pipelineProgress")
      .mockResolvedValue(historyProgress(null));
    const verification = vi
      .mocked(leadDiscoveryApi.historyCommandReceipt)
      .mockRejectedValue(httpFailure(404));
    const action = vi
      .spyOn(leadDiscoveryApi, "admitHistoryCommand")
      .mockRejectedValueOnce(httpFailure(503))
      .mockImplementation(async (_scope, id, input) =>
        receiptFixture(id, input),
      );
    render(tableUi(makeClient()));
    await screen.findByRole("heading", { name: source.title });
    fireEvent.click(historyButton(source.title));
    fireEvent.click(await screen.findByRole("button", { name: startLabel }));
    await screen.findByRole("button", { name: "Повторить ту же команду" });
    const original = action.mock.calls[0][2];
    expect(
      screen.queryByRole("button", { name: "Снять устаревшую команду" }),
    ).not.toBeInTheDocument();

    const newGeneration = crypto.randomUUID();
    progress.mockResolvedValue(
      historyProgress({
        ...historyJob(source.id, "COMPLETED"),
        generationId: newGeneration,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Обновить состояние" }));
    const dismiss = await screen.findByRole("button", {
      name: "Снять устаревшую команду",
    });
    expect(
      screen.getByRole("button", { name: "Повторить сбор" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Повторить ту же команду" }),
    ).toBeDisabled();
    const reads = progress.mock.calls.length;
    expect(readLeadHistoryCommand(scope, source.id)).toEqual(original);
    fireEvent.click(dismiss);
    await waitFor(() =>
      expect(readLeadHistoryCommand(scope, source.id)).toBeNull(),
    );
    expect(verification).toHaveBeenCalledTimes(2);
    expect(verification).toHaveBeenLastCalledWith(
      scope,
      source.id,
      original.clientCommandId,
      expect.any(AbortSignal),
    );
    expect(progress).toHaveBeenCalledTimes(reads + 1);
    expect(action).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Повторить сбор" }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    expect(action.mock.calls[1][2]).toMatchObject({
      kind: "START",
      expectedGenerationId: newGeneration,
    });
    expect(action.mock.calls[1][2].clientCommandId).not.toBe(
      original.clientCommandId,
    );
  });
  it("recovers a receipt that committed late instead of dismissing the command that changed generation", async () => {
    const source = sourceFixture();
    vi.spyOn(leadDiscoveryApi, "sources").mockResolvedValue({
      items: [source],
      hasMore: false,
      nextCursor: null,
    });
    const progress = vi
      .spyOn(leadDiscoveryApi, "pipelineProgress")
      .mockResolvedValue(historyProgress(null));
    let accepted!: LeadHistoryCommandReceipt;
    const action = vi
      .spyOn(leadDiscoveryApi, "admitHistoryCommand")
      .mockImplementation(async (_scope, id, input) => {
        accepted = receiptFixture(id, input);
        throw httpFailure(503);
      });
    const verification = vi
      .mocked(leadDiscoveryApi.historyCommandReceipt)
      .mockRejectedValueOnce(httpFailure(404))
      .mockImplementation(async () => accepted);
    render(tableUi(makeClient()));
    await screen.findByRole("heading", { name: source.title });
    fireEvent.click(historyButton(source.title));
    fireEvent.click(await screen.findByRole("button", { name: startLabel }));
    await screen.findByRole("button", { name: "Повторить ту же команду" });
    progress.mockResolvedValue(
      historyProgress({
        ...historyJob(source.id, "RUNNING"),
        generationId: accepted.generationId,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Обновить состояние" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Снять устаревшую команду" }),
    );
    expect(
      await screen.findByText(
        "Принято; результат выполнения не подтверждён этой квитанцией.",
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(readLeadHistoryCommand(scope, source.id)).toBeNull(),
    );
    expect(verification).toHaveBeenCalledTimes(2);
    expect(action).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Собираем историю")).toBeInTheDocument();
  });
  it("cancels active progress polling when the actual source dialog closes", async () => {
    const source = sourceFixture();
    vi.spyOn(leadDiscoveryApi, "sources").mockResolvedValue({
      items: [source],
      hasMore: false,
      nextCursor: null,
    });
    const progress = vi
      .spyOn(leadDiscoveryApi, "pipelineProgress")
      .mockResolvedValue(historyProgress(historyJob(source.id, "RUNNING")));
    vi.useFakeTimers();
    try {
      render(tableUi(makeClient()));
      await act(async () => vi.advanceTimersByTimeAsync(1));
      fireEvent.click(historyButton(source.title));
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(progress).toHaveBeenCalledTimes(1);
      closeHistory();
      await act(async () => vi.advanceTimersByTimeAsync(120_000));
      expect(progress).toHaveBeenCalledTimes(1);
      expect(leadDiscoveryApi.historyCommands).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it("does not admit a command from a partial progress response with controls but no collection generation", async () => {
    const source = sourceFixture();
    vi.spyOn(leadDiscoveryApi, "sources").mockResolvedValue({
      items: [source],
      hasMore: false,
      nextCursor: null,
    });
    vi.spyOn(leadDiscoveryApi, "pipelineProgress").mockResolvedValue(
      historyProgress({
        ...historyJob(source.id, "COMPLETED"),
        generationId: undefined,
      }),
    );
    const action = vi.spyOn(leadDiscoveryApi, "admitHistoryCommand");
    render(tableUi(makeClient()));
    await screen.findByRole("heading", { name: source.title });
    fireEvent.click(historyButton(source.title));
    const start = await screen.findByRole("button", { name: "Повторить сбор" });
    expect(start).toBeDisabled();
    expect(
      screen.getByText(/сервер не подтвердил допустимые команды или поколение/),
    ).toBeInTheDocument();
    fireEvent.click(start);
    expect(action).not.toHaveBeenCalled();
    expect(readLeadHistoryCommand(scope, source.id)).toBeNull();
  });
});
