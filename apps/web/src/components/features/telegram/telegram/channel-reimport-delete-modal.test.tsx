import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelReimportDeleteModal } from "./channel-reimport-delete-modal";

const { deleteByJob, postGroupSummaries, pushToast, startOperation } =
  vi.hoisted(() => ({
    deleteByJob: vi.fn(),
    postGroupSummaries: vi.fn(),
    pushToast: vi.fn(),
    startOperation: vi.fn(),
  }));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  telegramChannelsApi: {
    postGroupSummaries,
    lookupManagedPosts: vi.fn(),
  },
  withQuietApiFeedback: <T,>(action: () => Promise<T>) => action(),
}));

vi.mock("./use-posts-delete-job", () => ({
  usePostsDeleteJob: () => deleteByJob,
}));

vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast, startOperation }),
}));

function renderModal(onClose = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ChannelReimportDeleteModal
        open
        channelId="channel-1"
        mode="delete"
        onModeChange={vi.fn()}
        onClose={onClose}
      />
    </QueryClientProvider>,
  );
  return onClose;
}

async function loadFile() {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  const file = {
    name: "delete.json",
    text: async () => '{"groupIds":["g1"]}',
  };
  fireEvent.change(input, { target: { files: [file] } });
  const button = await screen.findByRole("button", {
    name: "Delete selected content",
  });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
}

describe("ChannelReimportDeleteModal save feedback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    postGroupSummaries.mockResolvedValue([
      { id: "g1", title: "Group", postsCount: 1 },
    ]);
  });

  it("hands the file to a server job and closes once the server has it", async () => {
    let resolve!: () => void;
    deleteByJob.mockReturnValue(new Promise<void>((r) => (resolve = r)));
    const onClose = renderModal();
    fireEvent.click(await loadFile());

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Delete selected content" }),
      ).toBeDisabled(),
    );
    expect(startOperation).not.toHaveBeenCalled();
    expect(pushToast).not.toHaveBeenCalled();

    resolve();
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(deleteByJob).toHaveBeenCalledWith({ postIds: [], groupIds: ["g1"] });
    // The shared job layer tells the outcome.
    expect(pushToast).not.toHaveBeenCalled();
  });

  it("keeps the window and the file on failure with one error alert", async () => {
    deleteByJob.mockRejectedValue(new Error("boom"));
    const onClose = renderModal();
    fireEvent.click(await loadFile());

    await waitFor(() => expect(pushToast).toHaveBeenCalledTimes(1));
    expect(pushToast.mock.calls[0][1]).toBe("error");
    expect(startOperation).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toHaveValue('{"groupIds":["g1"]}');
    expect(
      screen.getByRole("button", { name: "Delete selected content" }),
    ).toBeEnabled();
  });
});
