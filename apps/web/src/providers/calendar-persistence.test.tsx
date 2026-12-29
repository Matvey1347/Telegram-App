// @vitest-environment jsdom
import { QueryObserver, useIsRestoring, useQueryClient } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { markSession, QUERY_PERSIST_STORAGE_KEY } from "@/lib/features/identity/auth";
import { telegramChannelKeys, telegramPublicationScheduleKeys } from "@/lib/query-keys";
import { QueryProvider } from "./query-provider";

const range = { from: new Date().toISOString(), to: new Date(Date.now() + 86400000).toISOString() };
const keys = [
  [...telegramChannelKeys.select({ owned: true }), "w", "u"],
  [...telegramPublicationScheduleKeys.dashboard("w", ["channel"], range), "u"],
  [...telegramPublicationScheduleKeys.occurrences("channel", range), "w", "u"],
];
async function open() {
  const view = renderHook(() => ({ client: useQueryClient(), restoring: useIsRestoring() }), { wrapper: QueryProvider });
  await waitFor(() => expect(view.result.current.restoring).toBe(false));
  return { client: view.result.current.client, unmount: view.unmount };
}
beforeEach(() => {
  markSession("active");
  localStorage.setItem("selected-workspace-id", "w");
});
afterEach(() => localStorage.clear());

it.each([new Error("offline"), { response: { status: 503 }, config: { secret: "do-not-store" } }])(
  "restores the last confirmed board and week after a failed check %j", async (error) => {
    const first = await open();
    const client = first.client;
    for (const queryKey of keys) {
      client.setQueryData(queryKey, ["saved"]);
      await expect(client.fetchQuery({ queryKey, staleTime: 0, retry: false, queryFn: async () => { throw error; } })).rejects.toBe(error);
    }
    await waitFor(() => expect(localStorage.getItem(QUERY_PERSIST_STORAGE_KEY)).toBeTruthy(), { timeout: 2500 });
    expect(localStorage.getItem(QUERY_PERSIST_STORAGE_KEY)).not.toContain("do-not-store");
    first.unmount();
    const second = await open();
    for (const key of keys) expect(second.client.getQueryData(key)).toEqual(["saved"]);
    second.unmount();
  },
);

it.each([[401, 1], [403, 0], [403, 1], [403, 2]])("drops dashboard reads on %i from query %i", async (status, index) => {
  const { client, unmount } = await open();
  for (const key of keys) client.setQueryData(key, ["private"]);
  const sharedSelect = telegramChannelKeys.select({ owned: true });
  client.setQueryData(sharedSelect, ["private"]);
  localStorage.setItem(QUERY_PERSIST_STORAGE_KEY, "private");
  const denied = { response: { status } };
  await expect(client.fetchQuery({
    queryKey: keys[index], staleTime: 0, queryFn: async () => { throw denied; },
  })).rejects.toBe(denied);
  for (const key of keys) expect(client.getQueryData(key)).toBeUndefined();
  expect(client.getQueryData(sharedSelect)).toBeUndefined();
  expect(localStorage.getItem(QUERY_PERSIST_STORAGE_KEY)).toBeNull();
  unmount();
});

it("clears the in-memory calendar on local sign-out", async () => {
  const { client, unmount } = await open();
  for (const key of keys) client.setQueryData(key, ["private"]);
  const observer = new QueryObserver(client, { queryKey: keys[0], enabled: false });
  const unsubscribe = observer.subscribe(() => {});
  markSession("signed-out");
  expect(observer.getCurrentResult().data).toBeUndefined();
  unsubscribe();
  for (const key of keys) expect(client.getQueryData(key)).toBeUndefined();
  unmount();
});

it("keeps the selected workspace after switching and restarting", async () => {
  const first = await open();
  localStorage.setItem("selected-workspace-id", "next");
  first.client.setQueryData(["auth", "me"], { workspace: { id: "next" }, user: { id: "u" } });
  const next = [...telegramChannelKeys.select({ owned: true }), "next", "u"];
  first.client.setQueryData(next, ["next-only"]);
  await waitFor(() => expect(localStorage.getItem(QUERY_PERSIST_STORAGE_KEY)).toContain("next-only"), { timeout: 2500 });
  first.unmount();
  const second = await open();
  expect(second.client.getQueryData(next)).toEqual(["next-only"]);
  expect(second.client.getQueryData(keys[0])).toBeUndefined();
  second.unmount();
});

it("restores a verified session's board and week but discards a pre-redesign snapshot", async () => {
  const first = await open();
  first.client.setQueryData(["auth", "me"], { workspace: { id: "w" }, user: { id: "u" } });
  for (const key of keys) first.client.setQueryData(key, ["saved"]);
  await waitFor(() => expect(localStorage.getItem(QUERY_PERSIST_STORAGE_KEY)).toContain("saved"), { timeout: 2500 });
  first.unmount();
  const snapshot = JSON.parse(localStorage.getItem(QUERY_PERSIST_STORAGE_KEY)!);
  const second = await open();
  for (const key of keys) expect(second.client.getQueryData(key)).toEqual(["saved"]);
  second.unmount();

  localStorage.setItem(QUERY_PERSIST_STORAGE_KEY, JSON.stringify({ ...snapshot, buster: "cache-v3:workspace:w" }));
  const legacy = await open();
  for (const key of keys) expect(legacy.client.getQueryData(key)).toBeUndefined();
  legacy.unmount();
});
