import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MutualPromotionFolderFormModal,
  toPayload,
} from "./mutual-promotion-folder-form-modal";
import { emptyFolderDraft } from "./mutual-promotion-form-types";

function renderModal(
  folder: Parameters<typeof MutualPromotionFolderFormModal>[0]["folder"] = null,
  onBack?: () => void,
  initialDraftId?: string | null,
) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MutualPromotionFolderFormModal
        open
        folder={folder}
        onBack={onBack}
        initialDraftId={initialDraftId}
        timezone="Europe/Warsaw"
        channels={[]}
        accounts={[]}
        resourcesLoading={false}
        resourcesError={false}
        saving={false}
        onClose={vi.fn()}
        onSubmit={vi.fn().mockResolvedValue(undefined)}
      />
    </QueryClientProvider>,
  );
}

describe("MutualPromotionFolderFormModal drafts", () => {
  beforeEach(() => window.localStorage.clear());

  it("sends one equal-allocation intent without client-side rounding", () => {
    const draft = emptyFolderDraft("Europe/Warsaw");
    draft.title = "Paid channels";
    draft.participants = ["one", "two", "three"].map((channelId) => ({
      channelId,
      role: "PUBLISHER",
      inviteLinkId: `link-${channelId}`,
      accountId: "",
      amount: "",
    }));
    draft.bulkExpense = {
      enabled: true,
      accountId: "finance-account",
      totalAmount: "10.00",
    };

    const payload = toPayload(draft, "Europe/Warsaw");
    expect(payload.expenseAllocation).toEqual({
      mode: "EQUAL",
      accountId: "finance-account",
      totalAmount: 10,
    });
    expect(payload.participants).toHaveLength(3);
    expect(
      payload.participants.every(
        (participant) =>
          participant.role === "PAID" && participant.expense === null,
      ),
    ).toBe(true);
  });

  it("keeps folder drafts when going back and restores them on reentry", async () => {
    const onBack = vi.fn();
    const first = renderModal(null, onBack);
    fireEvent.change(screen.getByPlaceholderText("September // [date-range]"), {
      target: { value: "September exchange" },
    });
    await waitFor(() =>
      expect(
        window.localStorage.getItem("mutual-promotion-folder:draft:default"),
      ).toContain("September exchange"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Back to promotion types" }));
    expect(onBack).toHaveBeenCalledOnce();
    first.unmount();

    renderModal(null, onBack);
    expect(await screen.findByText("September exchange")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back to promotion types" })).toBeVisible();
    const continueButton = screen.getByRole("button", {
      name: "Continue draft September exchange",
    });
    expect(continueButton).toHaveTextContent("");
    fireEvent.click(continueButton);
    expect(
      screen.getByPlaceholderText("September // [date-range]"),
    ).toHaveValue("September exchange");
  });

  it("opens the chosen folder draft immediately and keeps it when opening a clean form", async () => {
    const key = "mutual-promotion-folder:draft:default";
    localStorage.setItem(key, JSON.stringify({ version: 3, drafts: [{
      id: "chosen-folder-draft",
      createdAt: "2026-11-20T10:00:00.000Z",
      updatedAt: "2026-11-20T10:00:00.000Z",
      schemaVersion: 1,
      form: { ...emptyFolderDraft("Europe/Warsaw"), title: "Chosen folder" },
    }] }));
    const previous = renderModal(null, undefined, "chosen-folder-draft");
    expect(screen.getByPlaceholderText("September // [date-range]")).toHaveValue("Chosen folder");
    previous.unmount();
    renderModal(null, undefined, null);
    expect(screen.getByPlaceholderText("September // [date-range]")).toHaveValue("");
    expect(localStorage.getItem(key)).toContain("Chosen folder");
  });

  it("deletes a draft without opening it", async () => {
    window.localStorage.setItem(
      "mutual-promotion-folder:draft:default",
      JSON.stringify({
        version: 2,
        drafts: [
          {
            version: 1,
            id: "draft-1",
            form: {
              title: "Delete me",
              startsDate: "2026-09-08",
              startsTime: "12:00",
              endsDate: "2026-09-09",
              endsTime: "12:00",
              notes: "",
              participants: [],
            },
          },
        ],
      }),
    );
    renderModal();

    const deleteButton = await screen.findByRole("button", {
      name: "Delete draft Delete me",
    });
    expect(deleteButton).toHaveClass("border-red-700", "text-red-300");
    fireEvent.click(deleteButton);
    expect(
      window.localStorage.getItem("mutual-promotion-folder:draft:default"),
    ).toBeNull();
    expect(
      screen.getByPlaceholderText("September // [date-range]"),
    ).toBeVisible();
  });

  it("keeps old drafts when starting and saving another one", async () => {
    window.localStorage.setItem(
      "mutual-promotion-folder:draft:default",
      JSON.stringify({
        version: 2,
        drafts: [
          {
            version: 1,
            id: "first",
            form: {
              title: "First draft",
              startsDate: "2026-09-08",
              startsTime: "12:00",
              endsDate: "2026-09-09",
              endsTime: "12:00",
              notes: "",
              participants: [],
            },
          },
        ],
      }),
    );
    renderModal();
    fireEvent.click(await screen.findByRole("button", { name: "Create new" }));
    fireEvent.change(screen.getByPlaceholderText("September // [date-range]"), {
      target: { value: "Second draft" },
    });

    await waitFor(() => {
      const stored = window.localStorage.getItem(
        "mutual-promotion-folder:draft:default",
      );
      expect(stored).toContain("First draft");
      expect(stored).toContain("Second draft");
    });
  });

  it("restores unfinished edits without mixing them with create drafts", async () => {
    const folder = {
      id: "folder-1",
      title: "Published title",
      titleTemplate: "Published title",
      startsAt: "2026-09-08T08:00:00.000Z",
      endsAt: "2026-09-10T08:00:00.000Z",
      notes: null,
      participants: [],
    } as never;
    const first = renderModal(folder);
    fireEvent.change(screen.getByPlaceholderText("September // [date-range]"), {
      target: { value: "Unfinished edited title" },
    });
    await waitFor(() =>
      expect(
        window.localStorage.getItem(
          "mutual-promotion-folder:edit:folder-1:draft:default",
        ),
      ).toContain("Unfinished edited title"),
    );
    expect(
      window.localStorage.getItem("mutual-promotion-folder:draft:default"),
    ).toBeNull();
    first.unmount();

    renderModal(folder);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Continue draft Unfinished edited title",
      }),
    );
    expect(
      screen.getByPlaceholderText("September // [date-range]"),
    ).toHaveValue("Unfinished edited title");
  });

  it("highlights the title preview and explains the publication step", () => {
    renderModal();
    fireEvent.change(screen.getByPlaceholderText("September // [date-range]"), {
      target: { value: "September // [date-range]" },
    });

    expect(screen.getByText(/^Preview:/)).toHaveClass("text-blue-300");
    expect(
      screen.getByText("Next: forward and schedule publications"),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Create folder & add posts" }),
    ).toBeVisible();
  });

  it("creates a paid-only folder without a publication step or link-use choice", async () => {
    const draft = emptyFolderDraft("Europe/Warsaw");
    draft.title = "Paid only";
    draft.participants = [
      {
        channelId: "channel-1",
        role: "PAID",
        inviteLinkId: "link-1",
        accountId: "account-1",
        amount: "10",
      },
    ];
    window.localStorage.setItem(
      "mutual-promotion-folder:draft:default",
      JSON.stringify({
        version: 2,
        drafts: [{ version: 1, id: "paid", form: draft }],
      }),
    );

    renderModal();
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue draft Paid only" }),
    );

    expect(screen.getByRole("button", { name: "Create folder" })).toBeVisible();
    expect(screen.queryByText("Link use")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Next: forward and schedule publications"),
    ).not.toBeInTheDocument();
    expect(
      toPayload(draft, "Europe/Warsaw").participants[0],
    ).not.toHaveProperty("inviteLinkMode");
  });
});

describe("MutualPromotionFolderFormModal save feedback", () => {
  beforeEach(() => window.localStorage.clear());

  function renderSaving(saving: boolean, onSubmit = vi.fn().mockResolvedValue(undefined)) {
    return render(
      <QueryClientProvider client={new QueryClient()}>
        <MutualPromotionFolderFormModal
          open
          folder={null}
          timezone="Europe/Warsaw"
          channels={[]}
          accounts={[]}
          resourcesLoading={false}
          resourcesError={false}
          saving={saving}
          onClose={vi.fn()}
          onSubmit={onSubmit}
        />
      </QueryClientProvider>,
    );
  }

  it("shows the body loader and disables the footer while the folder saves", () => {
    renderSaving(true);

    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(document.querySelector('fieldset[disabled]')).not.toBeNull();
  });

  it("keeps the typed title and shows no loader after a failed save", async () => {
    const draft = emptyFolderDraft("Europe/Warsaw");
    draft.title = "Kept on error";
    draft.participants = [
      { channelId: "channel-1", role: "PAID", inviteLinkId: "link-1", accountId: "account-1", amount: "10" },
    ];
    window.localStorage.setItem(
      "mutual-promotion-folder:draft:default",
      JSON.stringify({ version: 2, drafts: [{ version: 1, id: "kept", form: draft }] }),
    );
    const onSubmit = vi.fn().mockRejectedValue(new Error("server down"));
    renderSaving(false, onSubmit);
    fireEvent.click(await screen.findByRole("button", { name: "Continue draft Kept on error" }));

    fireEvent.click(screen.getByRole("button", { name: "Create folder" }));

    await waitFor(() => expect(screen.getByText(/Could not save the folder|Check/)).toBeTruthy());
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    expect(screen.getByDisplayValue("Kept on error")).toBeTruthy();
  });
});
