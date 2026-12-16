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

const loader = () => document.querySelector("[data-modal-loader]");

it("create post: loader and disabled footer while saving, then closes with one alert", async () => {
  let release: (value: unknown) => void = () => undefined;
  vi.mocked(telegramAdSalesApi.createManagedPostFromPlacement).mockReturnValue(
    new Promise((resolve) => { release = resolve; }) as never,
  );
  const setters = dialogs({ postEditorPlacement: { saleId: "s", placementId: "p" } });
  fireEvent.click(screen.getByRole("button", { name: "Create post" }));
  await waitFor(() => expect(loader()).not.toBeNull());
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  expect(setters.setPostEditorPlacement).not.toHaveBeenCalled();
  release({ telegramChannelId: "c" });
  await waitFor(() => expect(setters.setPostEditorPlacement).toHaveBeenCalledWith(null));
  expect(screen.getByText("Post created.")).toBeInTheDocument();
});

it("create post: failure keeps the modal open with an error alert and no loader", async () => {
  vi.mocked(telegramAdSalesApi.createManagedPostFromPlacement).mockRejectedValue(new Error("Channel offline"));
  const setters = dialogs({ postEditorPlacement: { saleId: "s", placementId: "p" } });
  fireEvent.click(screen.getByRole("button", { name: "Create post" }));
  await waitFor(() => expect(screen.getByText("Channel offline")).toBeInTheDocument());
  expect(loader()).toBeNull();
  expect(setters.setPostEditorPlacement).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue("Ad post")).toBeInTheDocument();
});

const assignment = {
  saleId: "s", placementId: "p", channelTitle: "Chan", slotDateLabel: "Mon",
  posts: [{ id: "post-1", title: "Post one", kind: "managed" as const, status: "PUBLISHED", dateValue: "" }],
};

it("link post: loader while saving, closes after success", async () => {
  let release: (value: unknown) => void = () => undefined;
  vi.mocked(telegramAdSalesApi.attachManagedPost).mockResolvedValue({} as never);
  vi.mocked(telegramAdSalesApi.reconcileSale).mockReturnValue(
    new Promise((resolve) => { release = resolve; }) as never,
  );
  const setters = dialogs({ pastSlotAssignment: assignment, selectedPastPostId: "post-1" });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(loader()).not.toBeNull());
  expect(screen.getByRole("button", { name: "Skip for now" })).toBeDisabled();
  expect(setters.setPastSlotAssignment).not.toHaveBeenCalled();
  release({ placements: [] });
  await waitFor(() => expect(setters.setPastSlotAssignment).toHaveBeenCalledWith(null));
  expect(screen.getByText("Post linked.")).toBeInTheDocument();
});

it("link post: failure keeps the modal open and the chosen post", async () => {
  vi.mocked(telegramAdSalesApi.attachManagedPost).mockRejectedValue(new Error("Already linked"));
  const setters = dialogs({ pastSlotAssignment: assignment, selectedPastPostId: "post-1" });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.getByText("Already linked")).toBeInTheDocument());
  expect(loader()).toBeNull();
  expect(setters.setPastSlotAssignment).not.toHaveBeenCalled();
  expect(setters.setSelectedPastPostId).not.toHaveBeenCalled();
});
