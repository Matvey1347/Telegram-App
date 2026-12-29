import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { scheduledTasksApi, type ScheduledTaskView } from "@/lib/api";
import { scheduledTaskKeys } from "@/lib/query-keys";
import { I18nProvider } from "@/providers/i18n-provider";
import { ScheduledTasksPage } from "./scheduled-tasks-page";

vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/lib/api", () => ({
  scheduledTasksApi: {
    list: vi.fn(),
    runs: vi.fn(),
    update: vi.fn(),
    runNow: vi.fn(),
  },
}));

const runsMock = vi.mocked(scheduledTasksApi.runs);
const listMock = vi.mocked(scheduledTasksApi.list);
const task: ScheduledTaskView = {
  key: "telegram-sync",
  name: "Telegram sync",
  description: "Synchronize Telegram data",
  scope: "WORKSPACE_OPERATION" as const,
  scheduleEditable: true,
  supportedFrequencies: ["DAILY"],
  notificationSupported: false,
  defaultSchedule: { frequency: "DAILY", time: "09:00", timezone: "UTC" },
  group: { key: "TELEGRAM" as const, name: "Telegram", description: "Telegram tasks" },
  workspaceId: "workspace-1",
  enabled: true,
  schedule: { frequency: "DAILY", time: "09:00", timezone: "UTC" },
  notifications: { notifyOnSuccess: false, notifyOnFailure: false, channel: "SYSTEM_TELEGRAM_BOT" },
  notificationState: "NOT_SUPPORTED",
  lastRun: null,
  nextRunAt: null,
  canRunNow: false,
  canEdit: true,
};

beforeEach(() => {
  listMock.mockReset().mockResolvedValue({ items: [task] });
  runsMock.mockReset().mockResolvedValue([]);
});

describe("ScheduledTasksPage dialogs", () => {
  it("shows the most recent synchronization result in the task list", () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const resultSummary = "Checked invite links of 1/1 channels; 1 new links, 1 updated links, 0 skipped links.";
    client.setQueryData(scheduledTaskKeys.list(), { items: [{ ...task, lastRun: {
      id: "run", taskKey: task.key, workspaceId: task.workspaceId, scheduledFor: null,
      trigger: "SCHEDULED", startedAt: "2026-12-20T01:00:00Z", finishedAt: null,
      status: "SUCCESS", durationMs: 100, resultSummary, error: null, createdAt: "2026-12-20T01:00:00Z",
    } }] });
    render(<QueryClientProvider client={client}><ScheduledTasksPage /></QueryClientProvider>);
    expect(screen.getByText(resultSummary)).toBeInTheDocument();
  });

  it("speaks the interface language, including the names the API sends", () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(scheduledTaskKeys.list(), { items: [{ ...task, name: "Daily analytics sync" }] });
    render(<I18nProvider initialLocale="ru"><QueryClientProvider client={client}><ScheduledTasksPage /></QueryClientProvider></I18nProvider>);
    expect(screen.getByText("Ежедневная аналитика")).toBeInTheDocument();
    expect(screen.getByText(/Каждый день в 09:00/)).toBeInTheDocument();
    expect(screen.queryByText("Workspace Operations")).toBeNull();
  });

  it("does not mount modal workflows until the user opens one", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    client.setQueryData(scheduledTaskKeys.list(), { items: [task] });

    render(
      <QueryClientProvider client={client}>
        <ScheduledTasksPage />
      </QueryClientProvider>,
    );

    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(await screen.findByRole("dialog", { name: "Telegram sync history" })).toBeInTheDocument();
    expect(runsMock).toHaveBeenCalledWith("telegram-sync", 20);
    fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(await screen.findByRole("dialog", { name: "Telegram sync" })).toBeInTheDocument();
  });
});

describe("ScheduledTasksPage edit save feedback", () => {
  const renderPage = () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    client.setQueryData(scheduledTaskKeys.list(), { items: [task] });
    render(
      <QueryClientProvider client={client}>
        <ScheduledTasksPage />
      </QueryClientProvider>,
    );
  };

  it("shows the body loader while saving and closes the modal on success", async () => {
    let resolve!: (value: ScheduledTaskView) => void;
    vi.mocked(scheduledTasksApi.update).mockReset().mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await screen.findByRole("dialog", { name: "Telegram sync" });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const loader = await screen.findByRole("status", { name: "Processing" });
    expect(loader).toHaveAttribute("data-modal-loader", "true");
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();

    resolve(task);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps the modal open with entered data and no loader after an error", async () => {
    vi.mocked(scheduledTasksApi.update)
      .mockReset()
      .mockRejectedValue(new Error("boom"));
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await screen.findByRole("dialog", { name: "Telegram sync" });
    const enabled = screen.getByLabelText("Enabled");
    expect(enabled.parentElement?.querySelector("[data-shared-switch]")).toBeInTheDocument();
    fireEvent.click(enabled);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(scheduledTasksApi.update).toHaveBeenCalledTimes(1),
    );
    await waitFor(() =>
      expect(screen.queryByRole("status", { name: "Processing" })).toBeNull(),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("Enabled")).not.toBeChecked();
  });
});
