import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { PlacementPostComposer } from "./placement-post-composer";

vi.mock(
  "@/components/features/telegram/telegram/telegram-post-preview",
  () => ({
    TelegramPostPreview: () => <div data-testid="telegram-preview" />,
  }),
);
vi.mock("@/components/features/telegram/telegram/telegram-text-editor", () => ({
  TelegramTextEditor: ({
    onButtonRowsChange,
  }: {
    onButtonRowsChange?: unknown;
  }) => (
    <div
      data-testid="telegram-editor"
      data-inline-buttons={onButtonRowsChange ? "editable" : "locked"}
    />
  ),
}));
vi.mock(
  "@/components/features/telegram/telegram/telegram-post-media-upload",
  () => ({
    TelegramPostMediaUpload: ({
      onChange,
    }: {
      onChange: (items: Array<{ kind: "VIDEO"; url: string }>) => void;
    }) => (
      <button
        type="button"
        onClick={() =>
          onChange([{ kind: "VIDEO", url: "https://cdn.test/post.mp4" }])
        }
      >
        Add video
      </button>
    ),
  }),
);

function renderComposer(
  overrides: Partial<ComponentProps<typeof PlacementPostComposer>> = {},
) {
  const onChange = vi.fn();
  const onLoadPublishedPosts = vi.fn();
  render(
    <PlacementPostComposer
      channelTitle="Test channel"
      draft={null}
      existingPostId={null}
      publishedPosts={[]}
      postsLoading={false}
      canCreate
      autoCreate={false}
      onChange={onChange}
      onLoadPublishedPosts={onLoadPublishedPosts}
      {...overrides}
    />,
  );
  return { onChange, onLoadPublishedPosts };
}

describe("PlacementPostComposer", () => {
  it("opens the custom post editor from the toggle", async () => {
    const { onChange } = renderComposer();

    expect(screen.getByRole("switch", { name: "Create advertising post from scratch" }).querySelector("[data-shared-switch]"))
      .toHaveClass("bg-neutral-600");

    await userEvent.click(
      screen.getByRole("switch", {
        name: "Create advertising post from scratch",
      }),
    );

    expect(onChange).toHaveBeenCalledWith({
      draft: expect.objectContaining({ title: "Advertising post", text: "" }),
      telegramPostId: null,
    });
  });

  it("automatically creates a draft for a future placement", () => {
    const { onChange } = renderComposer({ autoCreate: true });

    expect(onChange).toHaveBeenCalledWith({
      draft: expect.objectContaining({ title: "Advertising post", text: "" }),
      telegramPostId: null,
    });
  });

  it("saves the same default title in the Russian interface", () => {
    const onChange = vi.fn();
    render(<I18nProvider initialLocale="ru"><PlacementPostComposer channelTitle="Test channel" draft={null} existingPostId={null}
      publishedPosts={[]} postsLoading={false} canCreate autoCreate onLoadPublishedPosts={vi.fn()} onChange={onChange} /></I18nProvider>);

    expect(onChange).toHaveBeenCalledWith({ draft: expect.objectContaining({ title: "Advertising post" }), telegramPostId: null });
  });

  it("hides the per-channel toggle while editing a locked shared copy", () => {
    renderComposer({
      lockToDraft: true,
      draft: {
        title: "Advertising post",
        text: "Shared text",
        imageUrls: [],
        buttonRows: [],
      },
    });

    expect(screen.getByText("Advertising post")).toBeTruthy();
    expect(
      screen.queryByRole("switch", {
        name: "Create advertising post from scratch",
      }),
    ).toBeNull();
  });

  it("does not expose inline-button editing for an MTProto shared post", () => {
    renderComposer({
      lockToDraft: true,
      allowInlineButtonEditing: false,
      draft: {
        title: "Advertising post",
        text: "Shared text",
        imageUrls: [],
        buttonRows: [],
      },
    });

    expect(screen.getByTestId("telegram-editor")).toHaveAttribute(
      "data-inline-buttons",
      "locked",
    );
  });

  it("keeps video media when editing an advertising post", async () => {
    const { onChange } = renderComposer({
      draft: {
        title: "Advertising post",
        text: "Video",
        imageUrls: [],
        buttonRows: [],
      },
    });

    await userEvent.click(screen.getByRole("button", { name: "Add video" }));

    expect(onChange).toHaveBeenCalledWith({
      draft: expect.objectContaining({
        mediaItems: [
          { kind: "VIDEO", url: "https://cdn.test/post.mp4" },
        ],
        imageUrls: [],
      }),
      telegramPostId: null,
    });
  });

  it("resolves a pasted Telegram link without using the placement date", async () => {
    const onLoadPublishedPosts = vi.fn().mockResolvedValue({
      id: "post-2",
      title: "Linked post",
      publishedAt: "2026-08-20T10:00:00.000Z",
    });
    const { onChange } = renderComposer({ onLoadPublishedPosts });
    const user = userEvent.setup();

    await user.click(
      screen.getByRole("button", { name: "Select a published post" }),
    );
    fireEvent.paste(
      screen.getByPlaceholderText("Search posts or paste a Telegram link"),
      {
        clipboardData: {
          getData: () => "https://t.me/c/3988203250/2",
        },
      },
    );

    await waitFor(() => {
      expect(onLoadPublishedPosts).toHaveBeenLastCalledWith(
        "https://t.me/c/3988203250/2",
      );
      expect(onChange).toHaveBeenCalledWith({
        telegramPostId: "post-2",
        publishedAt: "2026-08-20T10:00:00.000Z",
        draft: null,
      });
    });
  });

  it("shows the linked post URL and engagement metrics", () => {
    renderComposer({
      existingPostId: "post-linked",
      publishedPosts: [
        {
          id: "post-linked",
          title: "Linked post",
          publishedAt: "2026-08-20T10:00:00.000Z",
          telegramPostUrl: "https://t.me/example/42",
          viewsCount: 1_250,
          reactionsCount: 56,
        },
      ],
    });

    expect(screen.getByText("Post linked")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /https:\/\/t\.me\/example\/42/ })).toBeInTheDocument();
    expect(screen.getByText("1,250 views")).toBeInTheDocument();
    expect(screen.getByText("56 reactions")).toBeInTheDocument();
  });

  it("uses explicit select and link inputs for a past placement", async () => {
    const onLoadPublishedPosts = vi.fn().mockResolvedValue({
      id: "post-past",
      title: "Past post",
      publishedAt: "2026-08-20T10:00:00.000Z",
    });
    const { onChange } = renderComposer({
      canCreate: false,
      onLoadPublishedPosts,
    });

    expect(
      screen.queryByRole("switch", {
        name: "Create advertising post from scratch",
      }),
    ).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Paste link" }));
    await userEvent.type(
      screen.getByRole("textbox", { name: "Telegram post link" }),
      "https://t.me/channel/42",
    );
    await userEvent.click(screen.getByRole("button", { name: "Use link" }));

    expect(onLoadPublishedPosts).toHaveBeenCalledWith(
      "https://t.me/channel/42",
    );
    expect(onChange).toHaveBeenCalledWith({
      telegramPostId: "post-past",
      publishedAt: "2026-08-20T10:00:00.000Z",
      draft: null,
    });
  });

  it("shows progress while resolving a pasted link", async () => {
    let resolvePost: ((post: { id: string; title: string; publishedAt: string }) => void) | undefined;
    const onLoadPublishedPosts = vi.fn(
      () =>
        new Promise<{ id: string; title: string; publishedAt: string }>(
          (resolve) => {
            resolvePost = resolve;
          },
        ),
    );
    renderComposer({ canCreate: false, onLoadPublishedPosts });
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Paste link" }));
    await user.type(
      screen.getByRole("textbox", { name: "Telegram post link" }),
      "https://t.me/channel/42",
    );
    await user.click(screen.getByRole("button", { name: "Use link" }));

    expect(screen.getByRole("button", { name: "Loading..." })).toBeDisabled();
    resolvePost?.({
      id: "post-loading",
      title: "Loaded post",
      publishedAt: "2026-08-20T10:00:00.000Z",
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Use link" })).toBeEnabled(),
    );
  });
});
