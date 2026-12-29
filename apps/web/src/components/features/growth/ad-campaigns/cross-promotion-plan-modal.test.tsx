import type { CreateCrossPromotionPlanPayload, CrossPromotionPlan } from "@telegram-system/shared";
import { BackgroundModalMount, BackgroundModalProvider } from "@/providers/background-modal-provider";
import { keepPreviousData, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import "@/components/ui/v2/dialog-test";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { telegramAdSalesApi } from "@/lib/api";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { CrossPromotionPlanModal } from "./cross-promotion-plan-modal";

const appearance = vi.hoisted(() => ({ v2: false }));
vi.mock("@/components/layout/v2/section-tabs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/layout/v2/section-tabs")>()),
  useIsV2: () => appearance.v2,
}));
beforeEach(() => {
  appearance.v2 = false;
  vi.spyOn(telegramAdSalesApi, "listProductsByChannels").mockResolvedValue({});
});
const draftSpy = vi.hoisted(() => ({ clearCurrentDraft: vi.fn() }));
vi.mock("@/hooks/use-workspace-modal-drafts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/use-workspace-modal-drafts")>();
  return {
    ...actual,
    useWorkspaceModalDrafts: (...args: Parameters<typeof actual.useWorkspaceModalDrafts>) => {
      const drafts = actual.useWorkspaceModalDrafts(...args);
      return { ...drafts, clearCurrentDraft: () => { draftSpy.clearCurrentDraft(); drafts.clearCurrentDraft(); } };
    },
  };
});

vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: vi.fn() }),
}));

function createQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { enabled: false } } });
}

it("numbers the mutual-promotion sections and keeps creation actions in the dialog footer", async () => {
  const client = createQueryClient();
  const onSubmit = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <CrossPromotionPlanModal
        open
        kind="DIRECT_MUTUAL"
        initial={null}
        channels={[]}
        networks={[]}
        loading={false}
        saving={false}
        onBack={vi.fn()}
        onClose={vi.fn()}
        onSubmit={onSubmit}
        onSaveDraft={vi.fn()}
      />
    </QueryClientProvider>,
  );

  expect(await screen.findByRole("heading", { name: "Promotion details" })).toHaveTextContent("1");
  expect(screen.getByRole("button", { name: /My side/ })).toHaveTextContent("2");
  expect(screen.getByRole("button", { name: /Partner side/ })).toHaveTextContent("3");
  const save = screen.getByRole("button", { name: "Save draft" });
  const schedule = screen.getByRole("button", { name: "Create" });
  expect(save.querySelector("svg")).toBeInTheDocument();
  expect(schedule.querySelector("svg")).toBeInTheDocument();
  expect(save.closest("footer")).toContainElement(schedule);
  expect(save.parentElement).toBe(schedule.parentElement);
  fireEvent.click(schedule);
  expect(screen.getByText(/Fix the highlighted fields before saving: /)).toBeVisible();
  expect(onSubmit).not.toHaveBeenCalled();
});

const post = { title: "", text: "Partner copy", imageUrls: [], buttonRows: [] };
const draftTitle = "Saved mutual promotion";
const scheduledAt = "2026-12-20T12:00:00.000Z";
const formDraft = {
  title: draftTitle,
  publisherIds: [],
  post,
  date: "2026-12-20",
  time: "12:00",
};
const savedPlan = {
  id: "saved-promotion",
  kind: "DIRECT_MUTUAL",
  title: draftTitle,
  status: "DRAFT",
  publicationPost: { ...post, formDraft },
  scheduledAt,
  createdAt: scheduledAt,
  updatedAt: scheduledAt,
  iconPresentation: null,
  activeJob: null,
  placementPostIds: [],
  publisherChannelIds: [],
  partnerChannelIds: [],
  targets: [],
  baselineTargetCounters: [],
  baselinePublisherSubscribers: [],
  targetResults: [],
  publisherResults: [],
  partnerResults: [],
} satisfies Omit<CrossPromotionPlan, "publicationPost"> & {
  publicationPost: CrossPromotionPlan["publicationPost"] & { formDraft: unknown };
};

it("keeps a partner debt when the classic editor loads channels after the plan", async () => {
  const at = "2031-01-11T11:00:00.000Z";
  const slot = { telegramChannelId: "own", telegramAdProductId: "format", scheduledAt: at };
  const initial = { ...savedPlan, status: "SCHEDULED", scheduledAt: at, publisherChannelIds: ["own"], targets: [],
    pendingPlacements: [{ id: "debt", side: "PARTNER", placements: [], targetChannelId: "partner", createdAt: at }],
    placementPostIds: [{ telegramChannelId: "own", managedPostId: "post", publicationId: "publisher-1" }],
    publicationPost: { ...post, publisherPlacements: [slot], publisherPublications: [{ id: "publisher-1", post, placements: [slot] }] },
  } as unknown as CrossPromotionPlan;
  const client = createQueryClient(), onSubmit = vi.fn().mockResolvedValue(undefined);
  const view = (channels: Array<{ id: string; title: string; adminLinks: object[] }>) => <QueryClientProvider client={client}>
    <CrossPromotionPlanModal open kind="DIRECT_MUTUAL" initial={initial} mode="edit" channels={channels as never} networks={[]} loading={false} saving={false}
      onClose={vi.fn()} onSubmit={onSubmit} onSaveDraft={vi.fn()} />
  </QueryClientProvider>;
  const rendered = render(view([]));
  await act(async () => {});
  rendered.rerender(view([{ id: "own", title: "My channel", adminLinks: [{}] }]));
  await act(async () => {});
  expect(screen.queryByText("My channel being promoted")).not.toBeInTheDocument();
  const time = screen.getAllByLabelText(/time/i).find((element) => element instanceof HTMLInputElement);
  expect(time).toBeDefined();
  fireEvent.change(time!, { target: { value: "15:00" } });
  fireEvent.click(screen.getByRole("button", { name: "Update" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSubmit.mock.calls[0][0].targets).toEqual([]);
});

async function renderSavedPlan(initial: CrossPromotionPlan, onUpdateDetails?: () => Promise<void>) {
  const client = createQueryClient();
  const onSaveDraft = vi.fn().mockResolvedValue(undefined);
  const onSubmit = vi.fn();
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <CrossPromotionPlanModal
        open
        kind={initial.kind}
        initial={initial}
        mode="edit"
        channels={[]}
        networks={[]}
        loading={false}
        saving={false}
        onClose={onClose}
        onSubmit={onSubmit}
        onSaveDraft={onSaveDraft}
        onUpdateDetails={onUpdateDetails}
      />
    </QueryClientProvider>,
  );
  // The saved draft is restored in a microtask; wait for it so clicks never race it.
  await act(async () => {});
  return { onSaveDraft, onSubmit, onClose };
}

it("shows an interrupted addition as read-only pending Telegram reconciliation", async () => {
  const { onSubmit } = await renderSavedPlan({ ...savedPlan, additionInterrupted: true });
  expect(screen.getByRole("alert")).toHaveTextContent(/may have been sent to Telegram/i);
  expect(screen.queryByRole("button", { name: /update|activate and schedule|save draft/i })).not.toBeInTheDocument();
  expect(onSubmit).not.toHaveBeenCalled();
});

it("saves edits to the same server draft without scheduling", async () => {
  const { onSaveDraft, onSubmit, onClose } = await renderSavedPlan(savedPlan);

  await screen.findByRole("button", { name: "Save draft" });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(onSaveDraft).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ title: draftTitle, post }),
    savedPlan.id,
  );
  expect(onSubmit).not.toHaveBeenCalled();
});

it.each<[string, Partial<CrossPromotionPlan>]>([
  ["scheduled", { status: "SCHEDULED" }],
  ["partially placed", {
    placementPostIds: [{ telegramChannelId: "test-channel", managedPostId: "already-placed" }],
  }],
  ["has an active job", {
    activeJob: {
      id: "schedule-job",
      kind: "cross_promotion.schedule",
      status: "RUNNING",
      progress: { phase: "CREATING_POSTS", completed: 1, total: 3, failed: 0 },
    },
  }],
  ["has no saved form draft", { publicationPost: post }],
])("hides Save draft when the plan %s", async (_reason, overrides) => {
  const { onSaveDraft, onSubmit } = await renderSavedPlan({ ...savedPlan, ...overrides });

  expect(await screen.findByRole("button", { name: "Update" })).toBeVisible();
  expect(screen.queryByLabelText("Promotion title")).toBeNull();
  expect(screen.queryByRole("button", { name: "Save draft" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Update" })).toBeVisible();
  expect(onSaveDraft).not.toHaveBeenCalled();
  expect(onSubmit).not.toHaveBeenCalled();
});

it("has no emoji picker and no promotion title field", async () => {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <CrossPromotionPlanModal
        open
        kind="DIRECT_MUTUAL"
        initial={null}
        channels={[]}
        networks={[]}
        loading={false}
        saving={false}
        onBack={vi.fn()}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        onSaveDraft={vi.fn()}
      />
    </QueryClientProvider>,
  );
  await screen.findByLabelText("Telegram username");
  expect(screen.queryByLabelText("Promotion title")).toBeNull();
  expect(screen.queryByText("Emoji")).toBeNull();
  expect(screen.queryByRole("button", { name: "Add emoji" })).toBeNull();
});

it("keeps the generated title (not the link name) when a tracking link is selected", async () => {
  const draft = {
    ...formDraft,
    title: "",
    partnerTelegram: "@acme",
    partnerIds: [],
    targets: [{ telegramChannelId: "c1", inviteLinkId: "link-1" }],
  };
  const { onSaveDraft } = await renderSavedPlan({
    ...savedPlan,
    title: "",
    publicationPost: { ...post, formDraft: draft },
  } as never);
  await screen.findByRole("button", { name: "Save draft" });
  expect(screen.queryByText("Telegram: @acme")).toBeNull();
  expect(screen.queryByLabelText("Promotion title")).toBeNull();
  await waitFor(() => {
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(onSaveDraft).toHaveBeenCalled();
  });
  expect(onSaveDraft).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: expect.stringContaining("@acme") }),
    savedPlan.id,
  );
});

it("keeps the legacy icon of an edited promotion", async () => {
  const { onSaveDraft } = await renderSavedPlan({
    ...savedPlan,
    publicationPost: { ...post, formDraft: { ...formDraft, iconId: "legacy-icon" } },
  } as never);
  await screen.findByRole("button", { name: "Save draft" });
  // The form hydrates from the saved draft asynchronously; retry until it has.
  await waitFor(() => {
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(onSaveDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({ iconId: "legacy-icon" }),
      savedPlan.id,
    );
  });
  expect(onSaveDraft).toHaveBeenLastCalledWith(
    expect.objectContaining({ iconId: "legacy-icon", title: draftTitle }),
    savedPlan.id,
  );
});

it("reopens collapsed My side and names the empty post field after a failed submit", async () => {
  const client = createQueryClient();
  render(
    <QueryClientProvider client={client}>
      <CrossPromotionPlanModal
        open
        kind="DIRECT_MUTUAL"
        initial={null}
        channels={[]}
        networks={[]}
        loading={false}
        saving={false}
        onBack={vi.fn()}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        onSaveDraft={vi.fn()}
      />
    </QueryClientProvider>,
  );
  const mySide = await screen.findByRole("button", { name: /My side/ });
  fireEvent.click(mySide);
  expect(mySide).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  expect(screen.getByText(/My side → Post text/)).toBeVisible();
  await waitFor(() => expect(mySide).toHaveAttribute("aria-expanded", "true"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Post text is required.");
  expect(screen.getByRole("button", { name: /Write manually/ })).toBeVisible();
  expect(screen.getByRole("alert").closest("section")).toHaveClass("border-red-500/70");
});

it("with a selected channel, reopens My side and the collapsed Partner post 1 to show the empty post error", async () => {
  const emptyPost = { ...post, text: "" };
  const initial = {
    ...savedPlan,
    publicationPost: { ...emptyPost, formDraft: { ...formDraft, publisherIds: ["own-1"], post: emptyPost } },
  } as unknown as CrossPromotionPlan;
  const client = createQueryClient();
  render(
    <QueryClientProvider client={client}>
      <CrossPromotionPlanModal
        open
        kind="DIRECT_MUTUAL"
        initial={initial}
        mode="edit"
        channels={[{ id: "own-1", title: "Own channel" } as never]}
        networks={[]}
        loading={false}
        saving={false}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        onSaveDraft={vi.fn()}
      />
    </QueryClientProvider>,
  );
  const mySide = await screen.findByRole("button", { name: /My side/ });
  const partnerPost = await screen.findByRole("button", { name: "Toggle partner post 1" });
  fireEvent.click(partnerPost);
  fireEvent.click(mySide);
  expect(mySide).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(screen.getByRole("button", { name: /^(Update|Create)$/ }));
  await waitFor(() => expect(mySide).toHaveAttribute("aria-expanded", "true"));
  expect(screen.getByText(/My side → Post text/)).toBeVisible();
  expect(await screen.findByRole("button", { name: "Toggle partner post 1" })).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("alert")).toHaveTextContent("Post text is required.");
  expect(screen.getByRole("button", { name: /Write manually/ })).toBeVisible();
});

it.each(["", "Другое"])("Update keeps the stored title when formDraft.title is %j", async (formTitle) => {
  const onUpdateDetails = vi.fn().mockResolvedValue(undefined);
  await renderSavedPlan({
    ...savedPlan,
    title: "Старое",
    status: "SCHEDULED",
    publicationPost: { ...post, formDraft: { ...formDraft, title: formTitle } },
  } as never, onUpdateDetails);
  await screen.findByRole("button", { name: "Update" });
  // The form hydrates from the saved draft asynchronously; retry until it has.
  await waitFor(() => {
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    expect(onUpdateDetails).toHaveBeenCalled();
  });
  expect(onUpdateDetails).toHaveBeenCalledWith(expect.objectContaining({ title: "Старое" }));
});

// R257: the plan window stays mounted between openings, so the submit lock must
// be released when the request settles, and must not be released while it runs.
function renderDraftPlan(onSubmit: (payload: CreateCrossPromotionPlanPayload, workspaceId?: string) => Promise<unknown>, hosted = false, publisherSettings?: { formatIds: Record<string, string>; times: Record<string, string> }) {
  const client = createQueryClient();
  const props = {
    kind: savedPlan.kind,
    initial: {
      ...savedPlan,
      publicationPost: { ...post, text: "Hello", formDraft: { ...formDraft, publisherIds: ["own-1"], post: { ...post, text: "Hello" }, ...(publisherSettings && { publisherSettings }) } },
    } as never,
    channels: [{ id: "own-1", title: "Own channel" } as never],
    networks: [],
    loading: false,
    saving: false,
    onClose: vi.fn(),
    onSubmit,
    onSaveDraft: vi.fn(),
  };
  const tree = (open: boolean, saving = false) => (
    <QueryClientProvider client={client}>
      {hosted ? <BackgroundModalProvider><BackgroundModalMount id="workspace-a:vp" open={open} onClose={props.onClose}><CrossPromotionPlanModal open={open} {...props} saving={saving} /></BackgroundModalMount></BackgroundModalProvider> : <CrossPromotionPlanModal open={open} {...props} saving={saving} />}
    </QueryClientProvider>
  );
  const view = render(tree(true));
  const reopen = async () => {
    view.rerender(tree(false));
    view.rerender(tree(true));
    await act(async () => {});
  };
  return { reopen, setSaving: () => view.rerender(tree(true, true)) };
}
const submitButton = () => screen.getByRole("button", { name: /^(Activate and schedule|Create|Schedule|Scheduling…)$/ });

it.each([["success", () => vi.fn().mockResolvedValue(undefined)], ["request error", () => vi.fn().mockRejectedValue(new Error("boom"))]])(
  "R257: submit (%s) leaves the window usable, also after reopening",
  async (_name, makeSubmit) => {
    const onSubmit = makeSubmit();
    const { reopen } = renderDraftPlan(onSubmit);
    await act(async () => {});
    await waitFor(() => {
      fireEvent.click(submitButton());
      expect(onSubmit, screen.queryByRole("alert")?.textContent ?? "").toHaveBeenCalled();
    });
    await act(async () => {});
    expect(submitButton()).toBeEnabled();
    expect(screen.queryByText("Scheduling…")).toBeNull();
    await reopen();
    expect(submitButton()).toBeEnabled();
  },
);

it("R257: reopening while a submit is still running does not allow a duplicate", async () => {
  let finish!: () => void;
  const onSubmit = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
  const { reopen } = renderDraftPlan(onSubmit);
  await act(async () => {});
  await waitFor(() => {
    fireEvent.click(submitButton());
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
  await reopen();
  fireEvent.click(submitButton());
  await act(async () => {});
  expect(onSubmit).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect(submitButton()).toBeEnabled();
});


it("reopens a dismissed VP with the original submission after an error", async () => {
  localStorage.setItem("selected-workspace-id", "workspace-a");
  let reject!: (error: Error) => void;
  const onSubmit = vi.fn().mockImplementationOnce(() => new Promise<void>((_, fail) => { reject = fail; })).mockResolvedValue(undefined);
  const modal = renderDraftPlan(onSubmit, true);
  await act(async () => {});
  await waitFor(() => { fireEvent.click(submitButton()); expect(onSubmit).toHaveBeenCalledOnce(); });
  modal.setSaving();
  fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  localStorage.setItem("selected-workspace-id", "workspace-b");
  await act(async () => reject(new Error("Schedule failed")));
  expect(screen.getByText("Schedule failed")).toBeVisible();
  expect(screen.getByText(/Switch back to the original workspace/)).toBeVisible();
  expect(submitButton()).toBeDisabled();
  expect(onSubmit).toHaveBeenCalledOnce();
  localStorage.setItem("selected-workspace-id", "workspace-a");
  window.dispatchEvent(new Event("telegram-system:workspace-changed"));
  await waitFor(() => expect(submitButton()).toBeEnabled());
  fireEvent.click(submitButton());
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
  expect(onSubmit.mock.calls[1]).toEqual(onSubmit.mock.calls[0]);
  expect(onSubmit.mock.calls[0][1]).toBe("workspace-a");
  localStorage.removeItem("selected-workspace-id");
});

// R9872: a partial save (Telegram did not confirm some channels) keeps the window
// open with the entered data so the same save can be repeated; only a full save closes it.
// Classic plan form (useIsV2 false). The v2 PromotionWizard is not covered yet: see task 9872.
const designs = [["classic", false]] as const;

it.each(designs)(
  "R9872: %s background partial save keeps the window open and a repeat sends the same payload",
  async (_design, v2) => {
    appearance.v2 = v2;
    localStorage.setItem("selected-workspace-id", "workspace-a");
    const onSubmit = vi.fn()
      .mockResolvedValueOnce({ saveReport: { failed: [{}], edited: [{}] } })
      .mockResolvedValue(undefined);
    renderDraftPlan(onSubmit, true);
    await act(async () => {});
    const fieldValues = () => Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")).map((field) => field.value);
    const valuesBefore = fieldValues();
    draftSpy.clearCurrentDraft.mockClear();
    await waitFor(() => {
      fireEvent.click(submitButton());
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    await act(async () => {});
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(fieldValues()).toEqual(valuesBefore);
    expect(draftSpy.clearCurrentDraft).not.toHaveBeenCalled();
    expect(screen.getByText(/Telegram did not confirm 1 of 2 channel changes/)).toBeVisible();
    expect(submitButton()).toBeEnabled();
    draftSpy.clearCurrentDraft.mockClear();
    fireEvent.click(submitButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(onSubmit.mock.calls[1]).toEqual(onSubmit.mock.calls[0]);
    await act(async () => {});
    expect(draftSpy.clearCurrentDraft).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    localStorage.removeItem("selected-workspace-id");
  },
);

it.each(designs)("R9872: %s background full save closes the window and clears the draft", async (_design, v2) => {
  appearance.v2 = v2;
  localStorage.setItem("selected-workspace-id", "workspace-a");
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  renderDraftPlan(onSubmit, true);
  await act(async () => {});
  draftSpy.clearCurrentDraft.mockClear();
  await waitFor(() => {
    fireEvent.click(submitButton());
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(draftSpy.clearCurrentDraft).toHaveBeenCalledTimes(1);
  localStorage.removeItem("selected-workspace-id");
});

it("R9872: a direct (calendar) partial save keeps the window open", async () => {
  appearance.v2 = false;
  const onSubmit = vi.fn().mockResolvedValue({ saveReport: { failed: [{}], edited: [{}] } });
  renderDraftPlan(onSubmit, false);
  await act(async () => {});
  await waitFor(() => {
    fireEvent.click(submitButton());
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
  await act(async () => {});
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.getByText(/Telegram did not confirm 1 of 2 channel changes/)).toBeVisible();
});

it.each([["classic form", false], ["calendar editor", true]])(
  "9995: a save while channel formats are loading is refused and sends no placement (%s)",
  async (_name, hosted) => {
    let loaded!: (value: Record<string, never>) => void;
    vi.mocked(telegramAdSalesApi.listProductsByChannels).mockReturnValueOnce(
      new Promise((resolve) => { loaded = resolve; }),
    );
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderDraftPlan(onSubmit, hosted);
    await act(async () => {});
    fireEvent.click(submitButton());
    await act(async () => {});
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/Channel formats are still loading/)).toBeVisible();
    await act(async () => loaded({}));
    await waitFor(() => {
      fireEvent.click(submitButton());
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
  },
);

it.each([["classic", false], ["v2", true]] as const)(
  "9995: the %s started-plan editor refuses an update until formats load",
  async (_design, v2) => {
    appearance.v2 = v2;
    vi.mocked(telegramAdSalesApi.listProductsByChannels).mockReturnValueOnce(new Promise(() => {}));
    const updateDetails = vi.fn();
    const { onSubmit } = await renderSavedPlan({
      ...savedPlan,
      status: "ACTIVE",
      publisherChannelIds: ["own-1"],
      publicationPost: { ...post, formDraft: { ...formDraft, publisherIds: ["own-1"] } },
    } as never, updateDetails);
    fireEvent.click(await screen.findByRole("button", { name: v2 ? "Save changes" : "Update" }));
    expect(await screen.findByText(/channel formats are still loading/i)).toBeVisible();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(updateDetails).not.toHaveBeenCalled();
  },
);

it.each([["classic", false], ["v2", true]] as const)(
  "9995: the %s editor refuses formats left over from a previous channel",
  async (_design, v2) => {
    appearance.v2 = v2;
    vi.mocked(telegramAdSalesApi.listProductsByChannels).mockReturnValue(new Promise(() => {}));
    const client = new QueryClient({ defaultOptions: { queries: { enabled: false, placeholderData: keepPreviousData } } });
    client.setQueryData(telegramAdSalesKeys.productsByChannels(["own-1"]), { "own-1": [{ id: "f1", name: "24 hours", deleteAfterHours: 24 }] });
    const onSubmit = vi.fn();
    const onUpdateDetails = vi.fn();
    const tree = (id: string) => <QueryClientProvider client={client}>
      <CrossPromotionPlanModal open kind="DIRECT_MUTUAL" mode="edit" initial={{ ...savedPlan, status: "ACTIVE", publisherChannelIds: [id], publicationPost: { ...post, formDraft: { ...formDraft, publisherIds: [id] } } } as never}
        channels={[{ id: "own-1", title: "First" } as never, { id: "own-2", title: "Second" } as never]} networks={[]} loading={false} saving={false}
        onClose={vi.fn()} onSubmit={onSubmit} onSaveDraft={vi.fn()} onUpdateDetails={onUpdateDetails} />
    </QueryClientProvider>;
    const view = render(tree("own-1"));
    await act(async () => {});
    view.rerender(tree("own-2"));
    await act(async () => {});
    fireEvent.click(await screen.findByRole("button", { name: v2 ? "Save changes" : "Update" }));
    expect(await screen.findByText(/channel formats are still loading/i)).toBeVisible();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onUpdateDetails).not.toHaveBeenCalled();
  },
);

it("9995: once the formats load, the saved placement keeps its format's delete time", async () => {
  vi.mocked(telegramAdSalesApi.listProductsByChannels).mockResolvedValue({
    "own-1": [{ id: "fmt-1", name: "Post", deleteAfterHours: 24 } as never],
  });
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  renderDraftPlan(onSubmit, false, { formatIds: { "own-1": "fmt-1" }, times: { "own-1": "12:00" } });
  await act(async () => {});
  await waitFor(() => {
    fireEvent.click(submitButton());
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
  expect(JSON.stringify(onSubmit.mock.calls[0][0])).toMatch(/"deleteAt":"\d{4}-/);
});
