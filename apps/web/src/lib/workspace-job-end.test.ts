import { QueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import type { WorkspaceJob } from "@telegram-system/shared";
import { expect, it, vi } from "vitest";
import { workspaceJobKeys } from "@/lib/query-keys";
import { workspaceJobEnd } from "./workspace-job-end";

const job = (status: WorkspaceJob["status"], id = "j1") =>
  ({ id, status }) as WorkspaceJob;
const wait = (signal?: AbortSignal) => {
  const client = new QueryClient();
  client.setQueryData(workspaceJobKeys.detail("j1"), job("QUEUED"));
  const told = vi.fn();
  void workspaceJobEnd(client, job("QUEUED"), signal).then(told);
  const read = async (next: WorkspaceJob) => {
    client.setQueryData(workspaceJobKeys.detail(next.id), next);
    await Promise.resolve();
  };
  return { client, told, read };
};

it("tells the end of its own job once, whoever reads it", async () => {
  const { told, read } = wait();
  await read(job("RUNNING"));
  await read(job("SUCCEEDED", "j2"));
  expect(told).not.toHaveBeenCalled();
  await read(job("PARTIAL"));
  await read(job("SUCCEEDED"));
  expect(told.mock.calls).toEqual([[job("PARTIAL")]]);
});

it("answers at once for a job that has ended", async () => {
  await expect(
    workspaceJobEnd(new QueryClient(), job("SUCCEEDED")),
  ).resolves.toEqual(job("SUCCEEDED"));
});

it("waits through a failed read, and no longer than the job can be read", async () => {
  const { client, told } = wait();
  const fail = (status: number) =>
    client
      .fetchQuery({
        queryKey: workspaceJobKeys.detail("j1"),
        retry: false,
        staleTime: 0,
        queryFn: () =>
          Promise.reject(
            new AxiosError("no", "", undefined, undefined, { status } as never),
          ),
      })
      .catch(() => undefined);
  await fail(503);
  expect(told).not.toHaveBeenCalled();
  await fail(404);
  expect(told).toHaveBeenCalledExactlyOnceWith(null);
});

it("stops when nobody waits any more", async () => {
  const window = new AbortController();
  const { told, read } = wait(window.signal);
  window.abort();
  await read(job("SUCCEEDED"));
  expect(told).toHaveBeenCalledExactlyOnceWith(null);
});
