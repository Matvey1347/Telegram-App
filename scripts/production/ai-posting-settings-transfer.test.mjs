import test from "node:test";
import assert from "node:assert/strict";
import {
  contentHash,
  ownerCredentials,
  redact,
  run,
  settingsDiff,
  transferConfiguration,
} from "./ai-posting-settings-transfer.mjs";

const identity = {
  workspaceId: "ws-1",
  workspaceName: "Business",
  channelId: "ch-1",
  channelTitle: "💌 Улюблені листівки 💌",
};

/** In-memory prod: one workspace, one channel; records every write. */
function fakeProd({
  configuration = {
    style: "old",
    channelAvatarWatermarkX: 90,
    spheres: [{ id: "s1", name: "Ранок" }],
  },
  normalize = (value) => value,
  fail,
} = {}) {
  const state = {
    version: 3,
    configuration,
    writes: [],
    files: new Map(),
    logs: [],
  };
  const api = async (method, path, { workspace, body } = {}) => {
    if (fail?.(method, path)) throw new Error(`${method} ${path}: HTTP 500`);
    if (path === "/workspaces")
      return [
        { id: "ws-1", name: "Business" },
        { id: "ws-2", name: "Test" },
      ];
    assert.equal(workspace, "ws-1");
    assert.equal(path, "/telegram-channels/ch-1/ai-posting");
    if (method === "GET")
      return {
        channel: { id: "ch-1", title: identity.channelTitle },
        configurationVersion: state.version,
        configuration: state.configuration,
      };
    assert.equal(method, "PUT");
    assert.deepEqual(
      Object.keys(body).sort(),
      ["configuration", "expectedConfigurationVersion"],
      "the write sends only the configuration and its version",
    );
    if (body.expectedConfigurationVersion !== state.version)
      throw new Error("PUT: HTTP 409 AI_POSTING_SETTINGS_CHANGED");
    state.writes.push(body);
    state.version += 1;
    state.configuration = normalize(body.configuration);
    return { configurationVersion: state.version };
  };
  const io = {
    api,
    readJson: (file) => structuredClone(state.files.get(file)),
    writeJson: (file, value) => state.files.set(file, structuredClone(value)),
    log: (line) => state.logs.push(line),
    now: () => new Date("2026-12-16T00:00:00Z"),
  };
  state.files.set("settings.json", {
    configuration: {
      style: "new",
      channelAvatarWatermarkX: 10,
      spheres: [
        { id: "s1", name: "Ранок" },
        { id: "s2", name: "Ніч" },
      ],
    },
  });
  return { state, io };
}
const base = { ...identity, file: "settings.json", out: "/out" };

test("the transfer writes editorial fields and keeps the channel-own prod fields", () => {
  assert.deepEqual(
    transferConfiguration(
      { style: "old", channelAvatarWatermarkX: 90 },
      { style: "new", channelAvatarWatermarkX: 10, ending: "" },
    ),
    { style: "new", channelAvatarWatermarkX: 90, ending: "" },
  );
});

test("diff is read-only and stores identity, version and hashes", async () => {
  const { state, io } = fakeProd();
  const { snapshotPath } = await run({ command: "diff", ...base }, io);
  assert.equal(state.writes.length, 0);
  const snapshot = state.files.get(snapshotPath);
  assert.deepEqual(
    {
      ...snapshot,
      configuration: undefined,
      configurationHash: undefined,
      targetHash: undefined,
      takenAt: undefined,
    },
    {
      kind: "ai-posting-settings-snapshot",
      ...identity,
      configurationVersion: 3,
      configuration: undefined,
      configurationHash: undefined,
      targetHash: undefined,
      takenAt: undefined,
    },
  );
  assert.equal(snapshot.configurationHash, contentHash(state.configuration));
  assert.ok(state.logs.some((line) => line.includes("+ spheres: Ніч (s2)")));
});

test("apply and rollback never write without --owner-approved", async () => {
  const { state, io } = fakeProd();
  const { snapshotPath } = await run({ command: "diff", ...base }, io);
  await assert.rejects(
    run({ command: "apply", ...base, snapshot: snapshotPath }, io),
    /закинь на прод/u,
  );
  await assert.rejects(
    run({ command: "rollback", ...base, receipt: "r.json" }, io),
    /закинь на прод/u,
  );
  assert.equal(state.writes.length, 0);
});

test("a wrong channel or workspace is refused before any write", async () => {
  const { state, io } = fakeProd();
  await assert.rejects(
    run({ command: "diff", ...base, channelTitle: "Інший канал" }, io),
    /Канал не совпадает/u,
  );
  await assert.rejects(
    run({ command: "diff", ...base, workspaceName: "Test" }, io),
    /Workspace не совпадает/u,
  );
  const { snapshotPath } = await run({ command: "diff", ...base }, io);
  state.files.set("other.json", {
    ...state.files.get(snapshotPath),
    channelId: "ch-9",
  });
  await assert.rejects(
    run(
      {
        command: "apply",
        ...base,
        snapshot: "other.json",
        ownerApproved: true,
      },
      io,
    ),
    /другому каналу/u,
  );
  assert.equal(state.writes.length, 0);
});

test("apply refuses when prod or the settings file changed after the diff", async () => {
  const { state, io } = fakeProd();
  const { snapshotPath } = await run({ command: "diff", ...base }, io);
  state.version = 4;
  await assert.rejects(
    run(
      {
        command: "apply",
        ...base,
        snapshot: snapshotPath,
        ownerApproved: true,
      },
      io,
    ),
    /изменились после diff/u,
  );
  state.version = 3;
  state.configuration = { ...state.configuration, style: "edited by owner" };
  await assert.rejects(
    run(
      {
        command: "apply",
        ...base,
        snapshot: snapshotPath,
        ownerApproved: true,
      },
      io,
    ),
    /изменились после diff/u,
  );
  assert.equal(state.writes.length, 0);
});

test("apply writes the reviewed plan once, verifies it and rollback restores the whole snapshot", async () => {
  const { state, io } = fakeProd();
  const before = structuredClone(state.configuration);
  const { snapshotPath } = await run({ command: "diff", ...base }, io);
  const applied = await run(
    { command: "apply", ...base, snapshot: snapshotPath, ownerApproved: true },
    io,
  );
  assert.equal(applied.code, 0);
  assert.equal(state.writes.length, 1);
  assert.equal(state.configuration.channelAvatarWatermarkX, 90);
  assert.equal(state.configuration.style, "new");
  const rolled = await run(
    {
      command: "rollback",
      ...base,
      receipt: applied.receiptPath,
      ownerApproved: true,
    },
    io,
  );
  assert.equal(rolled.code, 0);
  assert.deepEqual(state.configuration, before);
});

test("rollback stops when prod changed after apply", async () => {
  const { state, io } = fakeProd();
  const { snapshotPath } = await run({ command: "diff", ...base }, io);
  const { receiptPath } = await run(
    { command: "apply", ...base, snapshot: snapshotPath, ownerApproved: true },
    io,
  );
  state.configuration = { ...state.configuration, style: "later edit" };
  await assert.rejects(
    run(
      {
        command: "rollback",
        ...base,
        receipt: receiptPath,
        ownerApproved: true,
      },
      io,
    ),
    /Откат остановлен/u,
  );
  assert.equal(state.writes.length, 1);
});

test("a mismatch after the write is a non-zero result, and an incomplete rollback is an error", async () => {
  const { state, io } = fakeProd({
    normalize: (value) => ({ ...value, style: "trimmed" }),
  });
  const { snapshotPath } = await run({ command: "diff", ...base }, io);
  const applied = await run(
    { command: "apply", ...base, snapshot: snapshotPath, ownerApproved: true },
    io,
  );
  assert.equal(applied.code, 2);
  assert.ok(state.logs.some((line) => line.includes("отличается от плана")));
  await assert.rejects(
    run(
      {
        command: "rollback",
        ...base,
        receipt: applied.receiptPath,
        ownerApproved: true,
      },
      io,
    ),
    /не совпадает со снимком/u,
  );
});

test("API errors stop the flow without a write", async () => {
  const { state, io } = fakeProd({
    fail: (method, path) => method === "GET" && path.includes("ai-posting"),
  });
  await assert.rejects(run({ command: "diff", ...base }, io), /HTTP 500/u);
  assert.equal(state.writes.length, 0);
});

test("the diff never prints secrets", () => {
  const lines = settingsDiff(
    {
      botToken: "old",
      imageSearchSources: ["https://user:pw@example.com/feed?token=abc123"],
      ending: "x",
    },
    {
      botToken: "123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      imageSearchSources: ["https://example.com/?key=zzz"],
      ending: "Бот 123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    },
  ).join("\n");
  for (const secret of [
    "pw@",
    "abc123",
    "zzz",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    '"old"',
  ])
    assert.ok(!lines.includes(secret), secret);
  assert.match(lines, /botToken: <скрыто: \d+ симв\., sha256 [0-9a-f]{12}>/u);
  assert.equal(redact("https://a:b@h/x"), "https://<скрыто>@h/x");
});

test("owner credentials come from the Main Account block only, quotes stripped", () => {
  const file =
    "# доступы\n# Main Account Matvii\nlogin=\"owner@example.com\"\npassword='p w'\n# Secondary Account\nlogin=other@example.com\npassword=x\n";
  assert.deepEqual(ownerCredentials(file), {
    email: "owner@example.com",
    password: "p w",
  });
  assert.throws(
    () => ownerCredentials("# Secondary Account\nlogin=a\n"),
    /Main Account Matvii/u,
  );
});
