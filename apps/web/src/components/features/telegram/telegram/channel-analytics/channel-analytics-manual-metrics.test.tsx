import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { PostsTable } from "./channel-analytics-posts-table";

const post = {
  id: "p1",
  title: "Post",
  text: "Hello",
  publishedAt: "2026-12-01T10:00:00.000Z",
  manualOwnViews: 0,
  manualOwnReactions: 0,
};

function setup(onSave: () => Promise<unknown>) {
  render(
    <PostsTable
      channelId="c1"
      channelTitle="Chan"
      channelPhotoUrl={null}
      posts={[post] as never}
      subscribers={100}
      ownViewsPerPost={0}
      ownReactionsPerPost={0}
      onSaveManualMetrics={onSave as never}
    />,
  );
}

describe("manual metrics window", () => {
  it("stays open when saving fails and closes after success", async () => {
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(new Error("fail"))
      .mockResolvedValueOnce(undefined);
    setup(onSave);
    await userEvent.click(screen.getAllByTitle("Edit manual correction")[0]);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Own views")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByText("Own views")).toBeNull());
  });

  it("locks the window while the save request is pending", async () => {
    let resolve!: () => void;
    const onSave = vi.fn(() => new Promise<void>((r) => (resolve = r)));
    render(
      <PostsTable
        channelId="c1"
        channelTitle="Chan"
        channelPhotoUrl={null}
        posts={[post] as never}
        subscribers={100}
        ownViewsPerPost={0}
        ownReactionsPerPost={0}
        savingPostId="p1"
        onSaveManualMetrics={onSave as never}
      />,
    );
    await userEvent.click(screen.getAllByTitle("Edit manual correction")[0]);
    expect(document.querySelector("[aria-busy='true']")).not.toBeNull();
    resolve?.();
  });
});
