import { webcrypto } from "node:crypto";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leadDiscoveryApi } from "@/lib/features/growth/lead-discovery-api";
import { leadKeys } from "@/lib/features/growth/lead-discovery-query";
import { accountApi, authApi } from "@/lib/api";
import { accountKeys, authKeys } from "@/lib/query-keys";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import { clearAccessToken, setAccessToken } from "@/lib/features/identity/auth";
import { LeadDiscoveryPage } from "./lead-discovery-page";
import { LeadSources } from "./lead-sources";
import { LeadFeed } from "./lead-feed";
import { LeadSourceImport } from "./lead-source-import";
import {
  leadConfig,
  leadRefreshFixture,
  observationFixture,
  sourceFixture,
} from "./lead-fixtures.test-support";
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ setProgress: vi.fn(), pushToast: vi.fn(), clearProgress: vi.fn() }) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/ad-sales/leads",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => (
    <AppShellWorkspaceContext.Provider value={{ workspaceId: "workspace-one", availableWorkspaces: [], onSwitchWorkspace: async () => undefined }}>
      {children}
    </AppShellWorkspaceContext.Provider>
  ),
}));
vi.mock("../crm-navigation", () => ({ CrmNavigation: () => null }));
function mount(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryData(accountKeys.shell(), { id: "actor-one" });
  return {
    ...render(
      <QueryClientProvider client={client}><AppShellWorkspaceContext.Provider value={{workspaceId:"workspace-one",availableWorkspaces:[],onSwitchWorkspace:async()=>undefined}}>{node}</AppShellWorkspaceContext.Provider></QueryClientProvider>,
    ),
    client,
  };
}
beforeEach(() => {
  vi.restoreAllMocks();
  vi.stubGlobal("crypto",webcrypto);
  localStorage.setItem("selected-workspace-id", "workspace-one");
  setAccessToken(`fixture.${btoa(JSON.stringify({ sub: "actor-one" })).replace(/=+$/, "")}.unsigned`);

  vi.spyOn(leadDiscoveryApi, "listRefresh").mockResolvedValue([]);
  vi.spyOn(leadDiscoveryApi, "detailRefresh").mockResolvedValue(leadRefreshFixture);
  vi.spyOn(leadDiscoveryApi, "configForScope").mockResolvedValue(leadConfig);
  vi.spyOn(leadDiscoveryApi, "sources").mockResolvedValue({
    items: [sourceFixture()],
    hasMore: false,
    nextCursor: null,
  });
  vi.spyOn(leadDiscoveryApi, "feed").mockResolvedValue({
    items: [observationFixture()],
    hasMore: false,
    nextCursor: null,
  });
  vi.spyOn(leadDiscoveryApi, "analyze").mockResolvedValue({
    analyzed: 1,
    extracted: 1,
    skipped: 0,
    unknown: 0,
    failed: 0,
  });
  vi.spyOn(leadDiscoveryApi, "accounts").mockResolvedValue([]);
  vi.spyOn(authApi, "me").mockResolvedValue({
    user: { id: "actor-one" },
    workspace: {
      id: "workspace-one",
      access: { isOwner: true, permissionKeys: [] },
    },
  } as never);
});
afterEach(() => {
  vi.unstubAllGlobals();
  clearAccessToken();
  localStorage.removeItem("selected-workspace-id");
});
describe("Lead Discovery operational UI", () => {
  it("waits for the selected browser workspace before requesting actor-scoped configuration", async () => {
    localStorage.removeItem("selected-workspace-id");
    mount(<LeadDiscoveryPage />);
    await waitFor(() => expect(authApi.me).toHaveBeenCalledTimes(1));
    expect(leadDiscoveryApi.configForScope).not.toHaveBeenCalled();
    expect(leadDiscoveryApi.sources).not.toHaveBeenCalled();
    await act(async () => {
      localStorage.setItem("selected-workspace-id", "workspace-one");
      window.dispatchEvent(new Event("storage"));
    });
    await screen.findByRole("heading", { name: "Evidence source 1" });
    expect(leadDiscoveryApi.configForScope).toHaveBeenCalledWith(
      { workspaceId: "workspace-one", actorId: "actor-one" }, expect.any(AbortSignal),
    );
  });
  it("hides old actor controls until the new actor's authorization and configuration are loaded", async () => {
    const firstMe = { user: { id: "actor-one" }, workspace: { id: "workspace-one", access: { isOwner: true, permissionKeys: [] } } } as unknown as Awaited<ReturnType<typeof authApi.me>>;
    const secondMe = { user: { id: "actor-two" }, workspace: { id: "workspace-one", access: { isOwner: false, permissionKeys: ["adSales.leads.view"] } } } as unknown as Awaited<ReturnType<typeof authApi.me>>;
    let release!: (value: typeof secondMe) => void;
    vi.mocked(authApi.me).mockResolvedValueOnce(firstMe).mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    vi.spyOn(accountApi, "shell").mockResolvedValue({ id: "actor-two" } as Awaited<ReturnType<typeof accountApi.shell>>);
    vi.mocked(leadDiscoveryApi.configForScope).mockResolvedValueOnce(leadConfig).mockResolvedValueOnce({ ...leadConfig, canManage: false, canAnalyze: false });
    mount(<LeadDiscoveryPage />);
    await screen.findByRole("button", { name: "Обновить все каналы" });
    await act(async () => setAccessToken(`fixture.${btoa(JSON.stringify({ sub: "actor-two" })).replace(/=+$/, "")}.unsigned`));
    await waitFor(() => expect(authApi.me).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("button", { name: "Обновить все каналы" })).not.toBeInTheDocument();
    expect(leadDiscoveryApi.configForScope).toHaveBeenCalledTimes(1);
    await act(async () => release(secondMe));
    await screen.findByRole("heading", { name: "Evidence source 1" });
    expect(screen.queryByRole("button", { name: "Обновить все каналы" })).not.toBeInTheDocument();
    expect(leadDiscoveryApi.configForScope).toHaveBeenLastCalledWith(
      { workspaceId: "workspace-one", actorId: "actor-two" }, expect.any(AbortSignal),
    );
  });

  it("fails closed when refreshing authorization after an actor switch fails and cached old permissions remain", async () => {
    const firstMe = { user: { id: "actor-one" }, workspace: { id: "workspace-one", access: { isOwner: true, permissionKeys: [] } } } as unknown as Awaited<ReturnType<typeof authApi.me>>;
    const secondMe = { user: { id: "actor-two" }, workspace: { id: "workspace-one", access: { isOwner: false, permissionKeys: ["adSales.leads.view"] } } } as unknown as Awaited<ReturnType<typeof authApi.me>>;
    vi.mocked(authApi.me).mockResolvedValueOnce(firstMe).mockRejectedValueOnce(new Error("fixture authorization unavailable")).mockResolvedValueOnce(secondMe);
    vi.spyOn(accountApi, "shell").mockResolvedValue({ id: "actor-two" } as Awaited<ReturnType<typeof accountApi.shell>>);
    vi.mocked(leadDiscoveryApi.configForScope).mockResolvedValueOnce(leadConfig).mockResolvedValueOnce({ ...leadConfig, canManage: false, canAnalyze: false });
    const { client } = mount(<LeadDiscoveryPage />);
    await screen.findByRole("button", { name: "Обновить все каналы" });
    await act(async () => setAccessToken(`fixture.${btoa(JSON.stringify({ sub: "actor-two" })).replace(/=+$/, "")}.unsigned`));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not verify workspace access.");
    expect(client.getQueryData(authKeys.me())).toEqual(firstMe);
    expect(screen.queryByRole("button", { name: "Обновить все каналы" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tablist", { name: "Lead Discovery" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Evidence source 1" })).not.toBeInTheDocument();
    expect(leadDiscoveryApi.configForScope).toHaveBeenCalledTimes(1);
    expect(leadDiscoveryApi.sources).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("heading", { name: "Evidence source 1" });
    expect(leadDiscoveryApi.configForScope).toHaveBeenLastCalledWith(
      { workspaceId: "workspace-one", actorId: "actor-two" }, expect.any(AbortSignal),
    );
    expect(screen.queryByRole("button", { name: "Обновить все каналы" })).not.toBeInTheDocument();
  });

  it("fails closed if an actor-scoped configuration refresh fails with cached permissions", async () => {
    vi.mocked(leadDiscoveryApi.configForScope).mockResolvedValueOnce(leadConfig).mockRejectedValueOnce(new Error("fixture configuration unavailable"));
    const { client } = mount(<LeadDiscoveryPage />);
    await screen.findByRole("button", { name: "Обновить все каналы" });
    const key = leadKeys.configForActor("workspace-one", "actor-one");
    await act(async () => client.invalidateQueries({ queryKey: key, exact: true }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Lead Discovery could not be loaded");
    expect(client.getQueryData(key)).toEqual(leadConfig);
    expect(screen.queryByRole("button", { name: "Обновить все каналы" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Evidence source 1" })).not.toBeInTheDocument();
  });

  it("blocks discovery reads without the view permission", async () => {
    vi.mocked(authApi.me).mockResolvedValue({
      user: { id: "actor-one" },
      workspace: {
        id: "workspace-one",
        access: { isOwner: false, permissionKeys: [] },
      },
    } as never);
    mount(<LeadDiscoveryPage />);
    await screen.findByRole("alert");
    expect(leadDiscoveryApi.configForScope).not.toHaveBeenCalled();
    expect(leadDiscoveryApi.sources).not.toHaveBeenCalled();
  });
  it("opens sources without AI calls, account enumeration or feed reads", async () => {
    mount(<LeadDiscoveryPage />);
    expect(screen.queryByRole("tablist", { name: "Lead Discovery sections" })).toBeNull();
    await screen.findByText("Evidence source 1");
    expect(leadDiscoveryApi.analyze).not.toHaveBeenCalled();
    expect(leadDiscoveryApi.accounts).not.toHaveBeenCalled();
    expect(leadDiscoveryApi.feed).not.toHaveBeenCalled();
  });
  it("shows distinct coverage and metrics without inventing a no-ads window or qualification", async () => {
    mount(<LeadSources actorId="actor-one" workspace="workspace-one" config={leadConfig} />);
    await screen.findByText("Evidence source 1");
    expect(screen.getByText("Активен")).toBeTruthy();
    expect(screen.getByRole("row", { name: /Evidence source 1.*3 1.*1 Активен/ })).toBeTruthy();
    expect(screen.queryByText("Coverage: GAPPED")).toBeNull();
    expect(screen.queryByText(/^NO_ADS_30D$/)).toBeNull();
  });
  it("refreshes all connected sources across pages and reports individual failures", async () => {
    vi.mocked(leadDiscoveryApi.sources).mockImplementation(async (params) => params.cursor === "next"
      ? { items: [sourceFixture(2), { ...sourceFixture(3), channelId: null }], hasMore: false, nextCursor: null }
      : { items: [sourceFixture()], hasMore: true, nextCursor: "next" });
    vi.spyOn(leadDiscoveryApi, "admitRefresh").mockResolvedValue(leadRefreshFixture);
    mount(<LeadSources actorId="actor-one" workspace="workspace-one" config={leadConfig} />);
    fireEvent.click(await screen.findByRole("button", { name: "Обновить все каналы" }));
    expect(await screen.findByText(/Обновлено: 1 · Ошибок: 1 · Пропущено: 1/)).toBeTruthy();
    expect(leadDiscoveryApi.admitRefresh).toHaveBeenCalledTimes(1);
  });
  it("disables management controls for read-only users", async () => {
    mount(
      <LeadSources
        actorId="actor-one"
        workspace="workspace-one"
        config={{ ...leadConfig, canManage: false }}
      />,
    );
    await screen.findByText("Evidence source 1");
    expect(screen.queryByRole("button", { name: "Add source" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Validate access" }),
    ).toBeNull();
  });
  it("explains disconnected sources without pretending they are active", async () => {
    vi.mocked(leadDiscoveryApi.sources).mockResolvedValue({ items: [{ ...sourceFixture(), accountId: null, channelId: null, monitoringState: "PAUSED" }], hasMore: false, nextCursor: null });
    mount(<LeadSources actorId="actor-one" workspace="workspace-one" config={leadConfig}/>);
    await screen.findByText("Не подключён");
    expect(screen.getByRole("button", { name: "Обновить" })).toBeDisabled();
    expect(screen.getByRole("row", { name: /Evidence source 1/ }).querySelectorAll("td")[6]?.querySelector("[title]")?.getAttribute("title")).toMatch(/Требуется подключение Telegram/);
    expect(screen.queryByRole("button", { name: "Scan up to 50 posts" })).toBeNull();
  });
  it("explains membership and public manual scanning instead of showing an opaque paused code", async () => {
    vi.mocked(leadDiscoveryApi.sources).mockResolvedValue({ items: [
      { ...sourceFixture(1), channelId: null, monitoringState: "ACCESS_LOST", lastErrorCode: "LEAD_CHANNEL_MEMBERSHIP_REQUIRED" },
      { ...sourceFixture(2), monitoringState: "PAUSED", accessType: "PUBLIC_CHANNEL" },
    ], hasMore: false, nextCursor: null });
    mount(<LeadSources actorId="actor-one" workspace="workspace-one" config={leadConfig}/>);
    await screen.findByText("Нет подписки");
    expect(screen.getByText("Проверка вручную")).toBeTruthy();
    expect(screen.getByRole("row", { name: /Evidence source 1/ }).querySelectorAll("td")[6]?.querySelector("[title]")?.getAttribute("title")).toMatch(/должен быть участником/);
    expect(screen.queryByText("LEAD_CHANNEL_MEMBERSHIP_REQUIRED")).toBeNull();
  });
  it("loads source cursors while keeping status and search filters", async () => {
    vi.mocked(leadDiscoveryApi.sources)
      .mockResolvedValueOnce({
        items: [sourceFixture()],
        hasMore: true,
        nextCursor: "next-source",
      })
      .mockResolvedValue({
        items: [sourceFixture(2)],
        hasMore: false,
        nextCursor: null,
      });
    mount(<LeadSources actorId="actor-one" workspace="workspace-one" config={leadConfig} />);
    fireEvent.click(
      (await within(await screen.findByRole("navigation")).findAllByRole("button"))[1],
    );
    await waitFor(() =>
      expect(leadDiscoveryApi.sources).toHaveBeenLastCalledWith(
        { limit: 20, cursor: "next-source" },
        expect.any(AbortSignal),
      ),
    );
  });
  it("applies source search explicitly rather than refetching every keystroke", async () => {
    mount(<LeadSources actorId="actor-one" workspace="workspace-one" config={leadConfig} />);
    await screen.findByText("Evidence source 1");
    fireEvent.change(screen.getByRole("textbox", { name: "Поиск источников" }), {
      target: { value: "Education" },
    });
    expect(leadDiscoveryApi.sources).toHaveBeenCalledTimes(1);
    fireEvent.click(
      screen.getByRole("button", { name: "Найти" }),
    );
    await waitFor(() =>
      expect(leadDiscoveryApi.sources).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: "Education" }),
        expect.any(AbortSignal),
      ),
    );
  });
  it("handles failed source reads with a safe retry state", async () => {
    vi.mocked(leadDiscoveryApi.sources).mockRejectedValueOnce(
      new Error("private-session-secret"),
    );
    mount(<LeadSources actorId="actor-one" workspace="workspace-one" config={leadConfig} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "could not be loaded",
    );
    expect(screen.queryByText("private-session-secret")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Evidence source 1");
  });
  it("renders an empty feed without classifying or fabricating advertisements", async () => {
    vi.mocked(leadDiscoveryApi.feed).mockResolvedValue({
      items: [],
      hasMore: false,
      nextCursor: null,
    });
    mount(<LeadFeed workspace="workspace-one" config={leadConfig} />);
    await screen.findByText("No records match these filters.");
    expect(leadDiscoveryApi.analyze).not.toHaveBeenCalled();
  });
  it("shows UNKNOWN costs and requires a selected explicit analysis action", async () => {
    mount(<LeadFeed workspace="workspace-one" config={leadConfig} />);
    await screen.findByText("Public business offer 1");
    expect(
      screen.getByText("Classification cost: Unknown · UNKNOWN"),
    ).toBeTruthy();
    expect(leadDiscoveryApi.analyze).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Select material 1" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Analyze 1 selected materials" }),
    );
    await waitFor(() =>
      expect(leadDiscoveryApi.analyze).toHaveBeenCalledWith(["observation-1"]),
    );
  });
  it("bounds analysis selections to five and prevents double-tap execution", async () => {
    vi.mocked(leadDiscoveryApi.feed).mockResolvedValue({
      items: Array.from({ length: 6 }, (_, i) => observationFixture(i + 1)),
      hasMore: false,
      nextCursor: null,
    });
    vi.mocked(leadDiscoveryApi.analyze).mockReturnValue(new Promise(() => {}));
    mount(<LeadFeed workspace="workspace-one" config={leadConfig} />);
    await screen.findByText("Public business offer 6");
    for (let n = 1; n <= 6; n++)
      fireEvent.click(
        screen.getByRole("checkbox", { name: `Select material ${n}` }),
      );
    expect(screen.getByRole("alert")).toHaveTextContent("no more than 5");
    const button = screen.getByRole("button", {
      name: "Analyze 5 selected materials",
    });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() =>
      expect(leadDiscoveryApi.analyze).toHaveBeenCalledTimes(1),
    );
    expect(vi.mocked(leadDiscoveryApi.analyze).mock.calls[0][0]).toHaveLength(
      5,
    );
  });
  it("explains rejected evidence without silently retrying a paid analysis", async () => {
    vi.mocked(leadDiscoveryApi.analyze).mockResolvedValue({
      analyzed: 0, extracted: 0, skipped: 0, unknown: 0, failed: 1,
      failures: [{ observationId: "observation-1", stage: "classification", code: "LEAD_CLASSIFICATION_EVIDENCE_NOT_LITERAL" }],
    });
    mount(<LeadFeed workspace="workspace-one" config={leadConfig} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select material 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Analyze 1 selected materials" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("ИИ не подтвердил вывод");
    expect(leadDiscoveryApi.analyze).toHaveBeenCalledTimes(1);
  });
  it("sends the risk filter to the server instead of filtering one loaded page", async () => {
    mount(<LeadFeed workspace="workspace-one" config={leadConfig} />);
    await screen.findByText("Public business offer 1");
    fireEvent.click(
      screen.getByText("All risk states", { exact: true }).closest("button")!,
    );
    fireEvent.click(await screen.findByText("SUSPICIOUS", { exact: true }));
    fireEvent.click(screen.getByRole("button", { name: "Apply feed filters" }));
    await waitFor(() =>
      expect(leadDiscoveryApi.feed).toHaveBeenLastCalledWith(
        expect.objectContaining({ riskStatus: "SUSPICIOUS" }),
        expect.any(AbortSignal),
      ),
    );
  });
  it("previews duplicates/errors and imports valid new sources only after confirmation", async () => {
    vi.spyOn(leadDiscoveryApi, "preview").mockResolvedValue({
      rows: [
        {
          reference: "@new_source",
          normalizedKey: "tg:new_source",
          error: null,
          existingId: null,
        },
        {
          reference: "@existing",
          normalizedKey: "tg:existing",
          error: null,
          existingId: "source-existing",
        },
        {
          reference: "bad",
          normalizedKey: null,
          error: "INVALID_REFERENCE",
          existingId: null,
        },
      ],
      validCount: 2,
    });
    vi.spyOn(leadDiscoveryApi, "importSources").mockResolvedValue({
      created: 1,
      existing: 0,
      errors: [],
    });
    mount(<LeadSourceImport workspace="workspace-one" onClose={() => {}} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Source list" }), {
      target: { value: "@new_source\n@existing\nbad" },
    });
    fireEvent.change(
      screen.getByRole("textbox", { name: "Import processing reference" }),
      { target: { value: "policy:approved" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Preview sources" }));
    await screen.findByText("INVALID_REFERENCE");
    expect(leadDiscoveryApi.importSources).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Import valid new sources" }),
    );
    await waitFor(() =>
      expect(leadDiscoveryApi.importSources).toHaveBeenCalledWith([
        {
          type: "TELEGRAM_CHANNEL",
          reference: "@new_source",
          processingReference: "policy:approved",
        },
      ]),
    );
  });
});
