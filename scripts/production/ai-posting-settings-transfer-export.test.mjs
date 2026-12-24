import test from "node:test";
import assert from "node:assert/strict";
import { exportLocal } from "./ai-posting-settings-transfer-export.mjs";

const local = {
  channel: { id: "lc-1", title: "Канал" },
  configurationVersion: 7,
  configuration: {
    style: "new",
    spheres: [{ id: "s1", name: "Ранок" }],
    telegramBotToken: "123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    channelAvatarWatermarkX: 90,
    posts: [{ text: "не переносить" }],
  },
};

test("export writes only transferable editorial fields and refuses non-local URLs", async () => {
  const written = [];
  const calls = [];
  const io = {
    api: async (method, path, { workspace }) => {
      calls.push([method, path, workspace]);
      if (path.endsWith("/autopilot"))
        return { enabled: true, history: [{ summary: "не переносить" }] };
      return local;
    },
    writeJson: (file, value) => written.push([file, value]),
    now: () => new Date("2026-12-16T00:00:00Z"),
  };
  await exportLocal(
    { workspaceId: "lw", channelId: "lc-1", file: "/o.json" },
    io,
  );
  assert.deepEqual(calls, [
    ["GET", "/telegram-channels/lc-1/ai-posting", "lw"],
    ["GET", "/telegram-channels/lc-1/ai-posting/autopilot", "lw"],
  ]);
  const [file, value] = written[0];
  assert.equal(file, "/o.json");
  assert.deepEqual(Object.keys(value.configuration).sort(), [
    "spheres",
    "style",
  ]);
  assert.equal(value.sourceVersion, 7);
  assert.deepEqual(value.autopilot, { enabled: true });
  assert.equal(JSON.stringify(value).includes("не переносить"), false);
  assert.equal(JSON.stringify(value).includes("AAAA"), false);
  await assert.rejects(
    exportLocal({ workspaceId: "lw", channelId: "c" }, io),
    /--file/,
  );
});

test("localApi refuses non-local URLs and a missing token", async () => {
  const { localApi } =
    await import("./ai-posting-settings-transfer-export.mjs");
  assert.throws(
    () =>
      localApi({
        LOCAL_API_URL: "https://api.nexeloq.com/api",
        LOCAL_API_TOKEN: "x",
      }),
    /localhost/,
  );
  assert.throws(
    () =>
      localApi({
        LOCAL_API_URL: "http://localhost.evil.com/api",
        LOCAL_API_TOKEN: "x",
      }),
    /localhost/,
  );
  assert.throws(() => localApi({}), /LOCAL_API_TOKEN/);
  assert.equal(typeof localApi({ LOCAL_API_TOKEN: "x" }), "function");
});
