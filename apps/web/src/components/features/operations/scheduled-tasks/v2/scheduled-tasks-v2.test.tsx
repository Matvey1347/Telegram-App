import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import { scheduledTasksApi, type ScheduledTaskView } from "@/lib/api";
import { ScheduledTasksPage } from "../scheduled-tasks-page";

vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => true }));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/lib/api", () => ({ scheduledTasksApi: { list: vi.fn(), runs: vi.fn(), update: vi.fn(), runNow: vi.fn() } }));

const task = {
  key: "telegram-sync", name: "Telegram sync", description: "Synchronize Telegram data",
  scope: "WORKSPACE_OPERATION", scheduleEditable: true, supportedFrequencies: ["DAILY"], notificationSupported: false,
  group: { key: "TELEGRAM", name: "Telegram", description: "Telegram tasks" }, enabled: true,
  schedule: { frequency: "DAILY", time: "09:00", timezone: "UTC" },
  notifications: { notifyOnSuccess: false, notifyOnFailure: false, channel: "SYSTEM_TELEGRAM_BOT" },
  notificationState: "NOT_SUPPORTED", lastRun: null, nextRunAt: null, canRunNow: true, canEdit: true,
} as unknown as ScheduledTaskView;

it("shows tasks as rows that can be edited, inspected and run", async () => {
  vi.mocked(scheduledTasksApi.list).mockResolvedValue({ items: [task] });
  vi.mocked(scheduledTasksApi.runNow).mockResolvedValue({ taskKey: task.key } as never);
  render(<QueryClientProvider client={new QueryClient()}><ScheduledTasksPage /></QueryClientProvider>);
  const open = async () => fireEvent.click(await screen.findByRole("button", { name: /Telegram sync/ }));

  await open();
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.getAllByText("Daily at 09:00").length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole("button", { name: "Run now" }));
  await waitFor(() => expect(vi.mocked(scheduledTasksApi.runNow).mock.calls[0][0]).toBe(task.key));
  // A finished or failed run must not lock the button.
  await waitFor(() => expect(screen.getByRole("button", { name: "Run now" })).toBeEnabled());
  vi.mocked(scheduledTasksApi.runNow).mockRejectedValue(new Error("offline"));
  fireEvent.click(screen.getByRole("button", { name: "Run now" }));
  await waitFor(() => expect(scheduledTasksApi.runNow).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByRole("button", { name: "Run now" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Edit settings" }));
  expect(await screen.findByRole("dialog", { name: "Telegram sync" })).toBeInTheDocument();
  expect(screen.getByLabelText("Enabled")).toBeInTheDocument();
});

it("shows the outcome of the last run even for a disabled task", async () => {
  vi.mocked(scheduledTasksApi.list).mockResolvedValue({ items: [{ ...task, enabled: false,
    lastRun: { status: "SUCCESS", startedAt: "2026-12-20T01:00:00Z", resultSummary: "Done", error: null } } as ScheduledTaskView] });
  render(<QueryClientProvider client={new QueryClient()}><ScheduledTasksPage /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: /Telegram sync/ }));

  expect(screen.getByText("success")).toBeInTheDocument();
});
