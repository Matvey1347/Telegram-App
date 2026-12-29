/** @vitest-environment jsdom */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { RecoverMissingPostButton } from "./recover-missing-post-button";

const recover = vi.hoisted(() => vi.fn().mockResolvedValue({ ok: true }));
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({
  telegramChannelsApi: { recoverMissingPostToBot: recover },
}));
vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ locale: "en", t: (key: string) => key }),
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: toast }),
}));
vi.mock("@/i18n/error-localization", () => ({
  safeApiErrorMessage: () => "Specific bot error",
}));

it("recovers the selected post and refreshes its lists", async () => {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(
    <QueryClientProvider client={client}>
      <RecoverMissingPostButton channelId="channel" postId="post" />
    </QueryClientProvider>,
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: "telegram.posts.editor.recoverMissing",
    }),
  );
  await waitFor(() => expect(recover).toHaveBeenCalledWith("channel", "post"));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      "telegram.posts.editor.recoverMissingDone",
      "success",
    ),
  );
  await waitFor(() => expect(invalidate).toHaveBeenCalled());
});

it("shows the specific reason when recovery is refused", async () => {
  recover.mockRejectedValueOnce(new Error("no bot"));
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <RecoverMissingPostButton channelId="channel" postId="other" />
    </QueryClientProvider>,
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: "telegram.posts.editor.recoverMissing",
    }),
  );
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith("Specific bot error", "error"),
  );
});
