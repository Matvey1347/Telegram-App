import { QueryClient } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { telegramAdSalesApi } from "@/lib/api";
import { telegramChannelKeys } from "@/lib/query-keys";
import { AdSalesPostLinkDialogs } from "./ad-sales-post-link-dialogs";

vi.mock("@/lib/api", () => ({
  telegramAdSalesApi: { createManagedPostFromPlacement: vi.fn().mockResolvedValue({}) },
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
  const { unmount } = render(<AdSalesPostLinkDialogs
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
