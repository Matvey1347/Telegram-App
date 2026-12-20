import test from "node:test";
import assert from "node:assert/strict";
import {
  args,
  contentHash,
  redactDeep,
  ownerCredentials,
  preflight,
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
  echo,
  fail,
  afterPut,
} = {}) {
  const state = {
    version: 3,
    mode: "TEST",
    draftExpirationDays: 30,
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
        mode: state.mode === "REVIEW" ? "REVIEW" : "TEST",
        draftExpirationDays: state.draftExpirationDays,
      };
    assert.equal(method, "PUT");
    const allowed = [
      "configuration",
      "draftExpirationDays",
      "expectedConfigurationVersion",
    ];
    assert.ok(
      Object.keys(body).every((key) => allowed.includes(key)),
      "the write sends only the configuration, draft expiry and the version, never the mode",
    );
    assert.ok(
      !("mode" in body) && !("draftExpirationDays" in body.configuration),
      "the draft expiry travels as a top-level field, not inside the configuration",
    );
    if (body.expectedConfigurationVersion !== state.version)
      throw new Error("PUT: HTTP 409 AI_POSTING_SETTINGS_CHANGED");
    state.writes.push(body);
    state.version += 1;
    state.configuration = normalize(body.configuration);
    if (body.mode !== undefined) state.mode = body.mode;
    if (body.draftExpirationDays !== undefined)
      state.draftExpirationDays = body.draftExpirationDays;
    const written = {
      configurationVersion: state.version,
      configuration: echo ? body.configuration : state.configuration,
      mode: state.mode,
      draftExpirationDays: state.draftExpirationDays,
    };
    afterPut?.(state);
    return written;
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
  assert.equal(
    snapshot.configurationHash,
    contentHash({
      ...state.configuration,
      draftExpirationDays: 30,
    }),
  );
  assert.ok(state.logs.some((line) => line.includes("+ spheres: Ніч (s2)")));
});

test("diff reports the autopilot state next to the settings and never writes it", async () => {
  const { state, io } = fakeProd();
  const api = io.api;
  const autopilotCalls = [];
  io.api = async (method, path, options) => {
    if (path === "/telegram-channels/ch-1/ai-posting/autopilot") {
      autopilotCalls.push(method);
      return { enabled: false, history: [{ summary: "не показывать" }] };
    }
    return api(method, path, options);
  };
  state.files.set("settings.json", {
    configuration: { style: "old" },
    autopilot: { enabled: true },
  });
  await run({ command: "diff", ...base }, io);
  assert.deepEqual(autopilotCalls, ["GET"]);
  assert.equal(state.writes.length, 0);
  const line = state.logs.find((text) => text.includes("автопилот"));
  assert.match(line, /прод: выключен.*локально: включён/u);
  assert.match(line, /не переносится/u);
  assert.ok(!state.logs.join("\n").includes("не показывать"));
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

test("the receipt is saved even when the read after the write fails", async () => {
  let putDone = false;
  const { state, io } = fakeProd({
    fail: (method) => (method === "GET" ? putDone : false),
    afterPut: () => {
      putDone = true;
    },
  });
  const { snapshotPath } = await run({ command: "diff", ...base }, io);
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
    /HTTP 500/u,
  );
  assert.equal(state.writes.length, 1);
  assert.ok(
    [...state.files.keys()].some((file) => file.includes("receipt-")),
    "the receipt for rollback exists",
  );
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

test("a concurrent edit between the write and the check is reported and blocks the rollback", async () => {
  let once = true;
  const { state, io } = fakeProd({
    afterPut: (prod) => {
      if (!once) return;
      once = false;
      prod.version += 1;
      prod.configuration = { ...prod.configuration, style: "someone else" };
    },
  });
  const { snapshotPath } = await run({ command: "diff", ...base }, io);
  const applied = await run(
    { command: "apply", ...base, snapshot: snapshotPath, ownerApproved: true },
    io,
  );
  assert.equal(applied.code, 2);
  assert.equal(state.files.get(applied.receiptPath).writtenVersion, 4);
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
    /Откат остановлен/u,
  );
  assert.equal(state.configuration.style, "someone else");
});

test("a rollback that only reorders list items is not a match", async () => {
  const { io } = fakeProd({
    configuration: {
      style: "old",
      mediaPreferences: [
        { id: "m1", name: "Фото" },
        { id: "m0", name: "Відео" },
      ],
    },
    normalize: (value) => ({
      ...value,
      mediaPreferences: [...(value.mediaPreferences ?? [])].reverse(),
    }),
  });
  const { snapshotPath } = await run({ command: "diff", ...base }, io);
  const applied = await run(
    { command: "apply", ...base, snapshot: snapshotPath, ownerApproved: true },
    io,
  );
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
    /sha256 отличается/u,
  );
});

test("nested secrets and bearer tokens are never printed", () => {
  const value = {
    sources: [{ url: "https://x.test", auth: { accessToken: "ZZ-SECRET-1" } }],
    note: "Bearer ZZ-SECRET-2",
  };
  const text =
    JSON.stringify(redactDeep(value)) +
    settingsDiff({ ending: "" }, { ending: value }).join("\n");
  assert.ok(
    !text.includes("ZZ-SECRET-1") && !text.includes("ZZ-SECRET-2"),
    text,
  );
  assert.equal(
    redact("POST /x: HTTP 401 Bearer abc.def-ghi"),
    "POST /x: HTTP 401 Bearer <скрыто>",
  );
});

test("the argument parser accepts only known flags and a bare --owner-approved", async () => {
  assert.throws(
    () => args(["apply", "--ownerApproved", "false"]),
    /Неизвестный аргумент/u,
  );
  assert.throws(() => args(["apply", "--channel"]), /Нет значения/u);
  assert.throws(
    () => args(["apply", "--channel", "--owner-approved"]),
    /Нет значения/u,
  );
  assert.equal(
    args(["apply", "--channel", "ch-1", "--owner-approved"]).ownerApproved,
    true,
  );
  const { state, io } = fakeProd();
  const { snapshotPath } = await run({ command: "diff", ...base }, io);
  await assert.rejects(
    run(
      {
        command: "apply",
        ...base,
        snapshot: snapshotPath,
        ownerApproved: "false",
      },
      io,
    ),
    /закинь на прод/u,
  );
  assert.equal(state.writes.length, 0);
});

test("preflight refuses before any network call", () => {
  assert.throws(
    () => preflight({ command: "apply", ...base, snapshot: "s.json" }),
    /закинь на прод/u,
  );
  assert.throws(
    () => preflight({ command: "apply", ...base, ownerApproved: true }),
    /--snapshot/u,
  );
  assert.throws(
    () => preflight({ command: "diff", ...base, channelTitle: "" }),
    /--channel-title/u,
  );
});

test("draft expiry is transferred, diffed and rolled back; the mode is never sent, even if the file has it", async () => {
  const { state, io } = fakeProd();
  state.mode = "AUTOPILOT";
  state.files.set("settings.json", {
    configuration: {
      style: "old",
      automationMode: "REVIEW",
      mode: "REVIEW",
      draftExpirationDays: 7,
    },
  });
  const { snapshotPath } = await run({ command: "diff", ...base }, io);
  const joined = state.logs.join("\n");
  assert.match(joined, /draftExpirationDays: 30 → 7/u);
  const applied = await run(
    { command: "apply", ...base, snapshot: snapshotPath, ownerApproved: true },
    io,
  );
  assert.equal(applied.code, 0);
  assert.equal(state.mode, "AUTOPILOT", "a stored AUTOPILOT survives apply");
  assert.equal(state.draftExpirationDays, 7);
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
  assert.equal(state.mode, "AUTOPILOT", "and rollback");
  assert.equal(state.draftExpirationDays, 30);
});

test("rollback works when the PUT response echoes the request but prod stores new ids and default rows", async () => {
  const { state, io } = fakeProd({ echo: true });
  const before = structuredClone(state.configuration);
  state.normalize = null;
  const { snapshotPath } = await run({ command: "diff", ...base }, io);
  // prod stores rows under fresh ids; the response still shows the ids that were sent
  const put = io.api;
  io.api = async (method, path, options) => {
    const result = await put(method, path, options);
    if (method === "PUT")
      state.configuration = {
        ...state.configuration,
        spheres: state.configuration.spheres.map((item) => ({
          ...item,
          id: `new-${item.id}`,
        })),
      };
    return result;
  };
  const applied = await run(
    { command: "apply", ...base, snapshot: snapshotPath, ownerApproved: true },
    io,
  );
  assert.equal(applied.code, 0);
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
  assert.deepEqual(
    state.configuration.spheres.map(({ name }) => name),
    before.spheres.map(({ name }) => name),
  );
  assert.equal(state.configuration.style, before.style);
});

test("rollback ignores defaults prod added for keys the channel never had", async () => {
  const { state, io } = fakeProd({
    configuration: { style: "old" },
    normalize: (value) => ({ visualStyle: "", ...value }),
  });
  const { snapshotPath } = await run({ command: "diff", ...base }, io);
  const applied = await run(
    { command: "apply", ...base, snapshot: snapshotPath, ownerApproved: true },
    io,
  );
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
  assert.equal(state.configuration.style, "old");
});

test("rollback after a failed read-back relies on the version when the receipt only holds the echo", async () => {
  let putDone = false;
  let armed = true;
  const { state, io } = fakeProd({
    echo: true,
    normalize: (value) => ({ visualStyle: "", ...value }),
    fail: (method) => (method === "GET" ? putDone : false),
    afterPut: () => {
      putDone = armed;
    },
  });
  const before = structuredClone(state.configuration);
  const { snapshotPath } = await run({ command: "diff", ...base }, io);
  const options = { ...base, snapshot: snapshotPath, ownerApproved: true };
  await assert.rejects(run({ command: "apply", ...options }, io), /HTTP 500/u);
  const receiptPath = [...state.files.keys()].find((file) =>
    file.includes("receipt-"),
  );
  putDone = false;
  armed = false;
  const rolled = await run(
    { command: "rollback", ...base, receipt: receiptPath, ownerApproved: true },
    io,
  );
  assert.equal(rolled.code, 0);
  assert.equal(state.configuration.style, before.style);
});

test("a source with a UUID parent, a child sphere and a rubric verifies after prod re-saves it sorted and under new ids", async () => {
  const parent = "3f2a9c1e-8b7d-4e6a-9d10-5c4b3a2f1e00";
  const child = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
  const { state, io } = fakeProd({
    normalize: (value) => {
      const ids = new Map(
        (value.spheres ?? []).map((item) => [item.id, `p-${item.id}`]),
      );
      return {
        ...value,
        // prod returns spheres sorted by name with the child's parentId pointing at the re-assigned parent id
        spheres: [...(value.spheres ?? [])]
          .map((item) => ({
            ...item,
            id: ids.get(item.id),
            ...("parentId" in item && {
              parentId: item.parentId ? ids.get(item.parentId) : null,
            }),
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        rubrics: (value.rubrics ?? []).map((item) => ({
          ...item,
          id: `p-${item.id}`,
          sphereId: ids.get(item.sphereId) ?? null,
        })),
      };
    },
  });
  state.files.set("settings.json", {
    configuration: {
      style: "new",
      spheres: [
        { id: child, parentId: parent, name: "Дочірня" },
        { id: parent, parentId: null, name: "Яр" },
      ],
      rubrics: [{ id: "r1", name: "Рубрика", sphereId: child }],
    },
  });
  const { snapshotPath } = await run({ command: "diff", ...base }, io);
  const applied = await run(
    { command: "apply", ...base, snapshot: snapshotPath, ownerApproved: true },
    io,
  );
  assert.equal(applied.code, 0);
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
});

test("equal sphere names under different parents are not interchangeable after the write", async () => {
  const rows = (rubricSphere) => ({
    style: "new",
    spheres: [
      { id: "a", parentId: null, name: "А" },
      { id: "b", parentId: null, name: "Б" },
      { id: "a1", parentId: "a", name: "Спільна" },
      { id: "b1", parentId: "b", name: "Спільна" },
    ],
    rubrics: [{ id: "r1", name: "Р", sphereId: rubricSphere }],
  });
  const { io, state } = fakeProd({
    normalize: (value) => ({
      ...value,
      rubrics: value.rubrics.map((item) => ({ ...item, sphereId: "b1" })),
    }),
  });
  state.files.set("settings.json", { configuration: rows("a1") });
  const { snapshotPath } = await run({ command: "diff", ...base }, io);
  const applied = await run(
    { command: "apply", ...base, snapshot: snapshotPath, ownerApproved: true },
    io,
  );
  assert.equal(applied.code, 2);
});
