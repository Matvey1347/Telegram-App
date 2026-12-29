import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { WorkspaceJob } from "@telegram-system/shared";
import { beforeEach, expect, it, vi } from "vitest";
import { workspaceJobKeys } from "@/lib/query-keys";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { usePostsDeleteJob } from "./use-posts-delete-job";

const mocks = vi.hoisted(() => ({ ask: vi.fn(), track: vi.fn() }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  telegramChannelsApi: { deleteManagedPostsJob: mocks.ask },
}));
vi.mock("@/providers/workspace-jobs-provider", () => ({
  useWorkspaceJobs: () => ({ track: mocks.track }),
}));

const job = (changes: object = {}) =>
  ({
    id: "job",
    status: "RUNNING",
    failures: [],
    failuresTruncated: false,
    ...changes,
  }) as unknown as WorkspaceJob;
const payload = { postIds: ["a", "b"] };

function mount() {
  const client = new QueryClient();
  const { result, unmount } = renderHook(() => usePostsDeleteJob("c1"), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <TestI18nProvider>{children}</TestI18nProvider>
      </QueryClientProvider>
    ),
  });
  const end = (changes: object) =>
    act(
      async () =>
        void client.setQueryData(workspaceJobKeys.detail("job"), job(changes)),
    );
  return { remove: result.current, end, unmount };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.ask.mockResolvedValue({ job: job(), replayed: false });
});

it("resolves once the server has the work and names the deleted posts at the end", async () => {
  const { remove, end } = mount();
  const onDeleted = vi.fn();
  await act(() => remove(payload, onDeleted));
  expect(mocks.ask).toHaveBeenCalledWith("c1", payload, expect.any(String));
  expect(mocks.track).toHaveBeenCalledWith(job());
  expect(onDeleted).not.toHaveBeenCalled();

  await end({ status: "PARTIAL", failures: [{ stepKey: "b" }] });
  await waitFor(() => expect(onDeleted).toHaveBeenCalledWith(new Set(["a"])));
});

it("says nothing when it is not known which posts are gone", async () => {
  const { remove, end } = mount();
  const onDeleted = vi.fn();
  await act(() => remove(payload, onDeleted));
  await end({ status: "PARTIAL", failures: [], failuresTruncated: true });
  expect(onDeleted).not.toHaveBeenCalled();
});

it("leaves a page that was closed alone", async () => {
  const { remove, end, unmount } = mount();
  const onDeleted = vi.fn();
  await act(() => remove(payload, onDeleted));
  unmount();
  await end({ status: "SUCCEEDED" });
  expect(onDeleted).not.toHaveBeenCalled();
});

it("gives the refusal of the server to the page", async () => {
  mocks.ask.mockRejectedValue(
    Object.assign(new Error("busy"), {
      isAxiosError: true,
      response: { status: 409, data: { code: "X", message: "Channel is busy" } },
    }),
  );
  const { remove } = mount();
  await expect(remove(payload)).rejects.toMatchObject({
    response: { data: { message: "Channel is busy" } },
  });
});
