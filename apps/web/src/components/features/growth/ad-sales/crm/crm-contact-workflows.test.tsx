import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CrmContactDetail } from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CrmContactNotes } from "./crm-contact-notes";
import { CrmContactTasks } from "./crm-contact-tasks";

const mocks = vi.hoisted(() => ({
  listTasks: vi.fn(),
  createTask: vi.fn(),
  completeTask: vi.fn(),
  selectMembers: vi.fn(),
  listActivities: vi.fn(),
  createNote: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  authApi: { me: vi.fn() },
  workspaceMembersApi: { select: mocks.selectMembers },
  telegramAdSalesApi: {
    listCrmTasks: mocks.listTasks,
    createAdvertiserTask: mocks.createTask,
    completeCrmTask: mocks.completeTask,
    listAdvertiserActivities: mocks.listActivities,
    createAdvertiserNote: mocks.createNote,
  },
  iconsApi: {
    get: vi.fn(),
    list: vi.fn(),
    createEmoji: vi.fn(),
    createCustom: vi.fn(),
    createTemporaryImage: vi.fn(),
    upload: vi.fn(),
  },
}));

const contact = {
  id: "contact-1",
  ownerMemberId: "member-1",
} as CrmContactDetail;

function renderWithQuery(children: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  );
}

describe("CRM contact workflows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listTasks.mockResolvedValue({
      items: [
        {
          id: "task-1",
          title: "Call client",
          status: "OPEN",
          dueAt: "2026-09-04T10:00:00.000Z",
        },
      ],
    });
    mocks.selectMembers.mockResolvedValue([
      { id: "member-1", isCurrentUser: true, user: { name: "Owner" } },
    ]);
    mocks.createTask.mockResolvedValue({ id: "task-2" });
    mocks.completeTask.mockResolvedValue({ id: "task-1", status: "COMPLETED" });
    mocks.listActivities.mockResolvedValue({ items: [] });
    mocks.createNote.mockResolvedValue({ id: "activity-1" });
  });

  it("creates and completes contact tasks", async () => {
    renderWithQuery(<CrmContactTasks contact={contact} canEdit />);

    expect(await screen.findByText("Call client")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Complete" }));
    await waitFor(() =>
      expect(mocks.completeTask).toHaveBeenCalledWith("task-1"),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Add reminder" }),
    );

    fireEvent.change(screen.getByLabelText("Reminder text"), {
      target: { value: "Prepare offer" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Select Task due date" }));
    fireEvent.click(screen.getAllByRole("button", { name: "5" })[0]);
    fireEvent.change(screen.getByLabelText("Task due time"), {
      target: { value: "12:00" },
    });
    fireEvent.click(
      screen
        .getAllByRole("button", { name: "Add reminder" })
        .find((button) => button.getAttribute("type") === "submit") as HTMLButtonElement,
    );
    await waitFor(() =>
      expect(mocks.createTask).toHaveBeenCalledWith(
        "contact-1",
        expect.objectContaining({
          assignedMemberId: "member-1",
          title: "Prepare offer",
          type: "MANUAL",
        }),
      ),
    );
  });

  it("shows the modal loader while a reminder is created and keeps the form after a failure", async () => {
    let fail!: (error: Error) => void;
    mocks.createTask.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    renderWithQuery(<CrmContactTasks contact={contact} canEdit />);
    await screen.findByText("Call client");
    fireEvent.click(screen.getByRole("button", { name: "Add reminder" }));
    fireEvent.change(screen.getByLabelText("Reminder text"), { target: { value: "Keep me" } });
    fireEvent.click(screen.getByRole("button", { name: "Select Task due date" }));
    fireEvent.click(screen.getAllByRole("button", { name: "5" })[0]);
    fireEvent.change(screen.getByLabelText("Task due time"), { target: { value: "12:00" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Add reminder" })
      .find((button) => button.getAttribute("type") === "submit") as HTMLButtonElement);
    expect(await screen.findByRole("status", { name: "Processing" })).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");
    fail(new Error("boom"));
    await waitFor(() => expect(screen.queryByRole("status", { name: "Processing" })).not.toBeInTheDocument());
    expect(screen.getByLabelText("Reminder text")).toHaveValue("Keep me");
  });

  it("adds a note to the contact activity history", async () => {
    renderWithQuery(<CrmContactNotes contact={contact} canEdit />);

    expect(
      await screen.findByText("No notes or activity yet."),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("New contact note"), {
      target: { value: "Client prefers morning calls" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add note" }));

    await waitFor(() =>
      expect(mocks.createNote).toHaveBeenCalledWith("contact-1", {
        type: "NOTE_ADDED",
        title: "Client prefers morning calls",
      }),
    );
  });
});
