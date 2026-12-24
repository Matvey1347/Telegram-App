import { afterEach, expect, it, vi } from "vitest";

import { telegramChannelsApi } from "@/lib/api";
import { ApiStreamError } from "@/lib/http/api-progress";
import { requestErrorMessage } from "./telegram-channels-workspace-utils";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("shows the server message when channel import is rejected before streaming", async () => {
  const response = {
    message: "Choose an authorized Telegram source.",
    code: "SOURCE_REJECTED",
    details: "The selected source is unavailable.",
  };
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(response), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const onProgress = vi.fn();

  const error = await telegramChannelsApi
    .importWithProgress({ input: "@example_source" }, onProgress)
    .catch((caught: unknown) => caught);

  expect(fetchMock).toHaveBeenCalledWith(
    expect.stringMatching(/\/telegram-channels\/import-stream$/),
    expect.objectContaining({ method: "POST" }),
  );
  expect(onProgress).not.toHaveBeenCalled();
  expect(error).toBeInstanceOf(ApiStreamError);
  expect(error).toMatchObject({ ...response, status: 400 });
  expect(requestErrorMessage(error, "Failed to import source.")).toBe(
    response.message,
  );
});
