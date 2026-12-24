import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelReimportDeleteModal } from "./channel-reimport-delete-modal";

const { deletePostGroup, postGroupSummaries, pushToast, startOperation } =
  vi.hoisted(() => ({
    deletePostGroup: vi.fn(),
    postGroupSummaries: vi.fn(),
    pushToast: vi.fn(),
    startOperation: vi.fn(),
  }));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  telegramChannelsApi: {
    deletePostGroup,
    postGroupSummaries,
    deleteManagedPosts: vi.fn(),
    lookupManagedPosts: vi.fn(),
  },
  withQuietApiFeedback: <T,>(action: () => Promise<T>) => action(),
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

  it("disables the footer during deletion, shows one alert and closes on success", async () => {
    let resolve!: () => void;
    deletePostGroup.mockReturnValue(new Promise<void>((r) => (resolve = r)));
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
    expect(pushToast).toHaveBeenCalledTimes(1);
    expect(pushToast).toHaveBeenCalledWith("Deleted 1 items.", "success");
  });

  it("keeps the window and the file on failure with one error alert", async () => {
    deletePostGroup.mockRejectedValue(new Error("boom"));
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
