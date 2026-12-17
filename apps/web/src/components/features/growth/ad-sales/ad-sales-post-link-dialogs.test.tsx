import { QueryClient } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { telegramAdSalesApi } from "@/lib/api";
import { telegramChannelKeys } from "@/lib/query-keys";
import { renderWithProviders } from "@/test/render-with-providers";
import { AdSalesPostLinkDialogs } from "./ad-sales-post-link-dialogs";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  telegramAdSalesApi: {
    createManagedPostFromPlacement: vi.fn().mockResolvedValue({}),
    attachManagedPost: vi.fn(),
    reconcileSale: vi.fn(),
  },
}));

it("invalidates the channel from the created post without a cached deal", async () => {
  const client = new QueryClient();
  const saleId = "deal";
  const placementId = "placement";
  const channelId = "channel";
  const financialSummary = telegramChannelKeys.financialSummary(channelId);
  const analytics = telegramChannelKeys.analytics(channelId);
  vi.mocked(telegramAdSalesApi.createManagedPostFromPlacement).mockResolvedValue({
    telegramChannelId: channelId,
  } as Awaited<ReturnType<typeof telegramAdSalesApi.createManagedPostFromPlacement>>);
  client.setQueryData(financialSummary, {});
  client.setQueryData(analytics, {});
  const { unmount } = renderWithProviders(<AdSalesPostLinkDialogs
    pastSlotAssignment={null}
    setPastSlotAssignment={vi.fn()}
    selectedPastPostId=""
    setSelectedPastPostId={vi.fn()}
    postEditorPlacement={{ saleId, placementId }}
    setPostEditorPlacement={vi.fn()}
    postTitle="Ad placement"
    setPostTitle={vi.fn()}
    postText=""
    setPostText={vi.fn()}
    postImages=""
    setPostImages={vi.fn()}
    queryClient={client}
  />);
  try {
    fireEvent.click(screen.getByRole("button", { name: "Create post" }));
    expect(telegramAdSalesApi.createManagedPostFromPlacement).toHaveBeenCalledWith(
      saleId, placementId, expect.objectContaining({ title: "Ad placement" }),
    );
    await waitFor(() => {
      expect(client.getQueryState(financialSummary)?.isInvalidated).toBe(true);
      expect(client.getQueryState(analytics)?.isInvalidated).toBe(true);
    });
  } finally {
    unmount();
    client.clear();
  }
});

function dialogs(overrides: Partial<Parameters<typeof AdSalesPostLinkDialogs>[0]>) {
  const setters = {
    setPastSlotAssignment: vi.fn(),
    setSelectedPastPostId: vi.fn(),
    setPostEditorPlacement: vi.fn(),
  };
  const client = new QueryClient();
  renderWithProviders(<AdSalesPostLinkDialogs
    pastSlotAssignment={null}
    selectedPastPostId=""
    postEditorPlacement={null}
    postTitle="Ad post"
    setPostTitle={vi.fn()}
    postText="Body"
    setPostText={vi.fn()}
    postImages=""
    setPostImages={vi.fn()}
    queryClient={client}
    {...setters}
    {...overrides}
  />);
  return setters;
}

const assignment = {
  saleId: "s", placementId: "p", channelTitle: "Chan", slotDateLabel: "Mon",
  posts: [{ id: "post-1", title: "Post one", kind: "managed" as const, status: "PUBLISHED", dateValue: "" }],
};

it.each([
  ["Create post", "Cancel", "Post created."],
  ["Save", "Skip for now", "Post linked."],
])("%s preserves the draft after failure and closes after retry", async (label, cancel, message) => {
  const create = label === "Create post";
  const setters = dialogs(create
    ? { postEditorPlacement: { saleId: "s", placementId: "p" } }
    : { pastSlotAssignment: assignment, selectedPastPostId: "post-1" });
  const close = create ? setters.setPostEditorPlacement : setters.setPastSlotAssignment;
  const request = create ? telegramAdSalesApi.createManagedPostFromPlacement : telegramAdSalesApi.reconcileSale;
  vi.mocked(telegramAdSalesApi.attachManagedPost).mockResolvedValue({} as never);
  let finish!: () => void;
  vi.mocked(request).mockRejectedValueOnce(new Error("Channel offline")).mockReturnValueOnce(
    new Promise(resolve => { finish = () => resolve({ telegramChannelId: "c", placements: [] }); }) as never,
  );
  const submit = screen.getByRole("button", { name: label });
  fireEvent.click(submit);
  expect(await screen.findByText("Channel offline")).toBeInTheDocument();
  expect(document.querySelector("[data-modal-loader]")).toBeNull();
  expect(close).not.toHaveBeenCalled();
  if (create) expect(screen.getByDisplayValue("Ad post")).toBeInTheDocument();
  else expect(setters.setSelectedPastPostId).not.toHaveBeenCalled();
  fireEvent.click(submit);
  expect(document.querySelector("[data-modal-loader]")).not.toBeNull();
  expect(screen.getByRole("button", { name: cancel })).toBeDisabled();
  expect(screen.queryByText(/Processing|Saving/i)).toBeNull();
  expect(close).not.toHaveBeenCalled();
  finish();
  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(close).toHaveBeenCalledWith(null);
});
