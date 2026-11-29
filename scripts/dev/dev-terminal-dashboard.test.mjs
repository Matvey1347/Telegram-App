import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { stripVTControlCharacters } from "node:util";
import stringWidth from "string-width";
import {
  compactLine,
  createDevTerminalDashboard,
  createOutputCapture,
  dashboardLines,
  isUsefulDiagnostic,
} from "./dev-terminal-dashboard.mjs";

test("renders Nexeloq and Finance in separate dashboard columns", () => {
  const services = new Map([
    [
      "nexeloq-api",
      { column: "nexeloq", label: "API", detail: ":4000", state: "ready" },
    ],
    [
      "finance-api",
      { column: "finance", label: "API", detail: ":4001", state: "starting" },
    ],
  ]);
  const output = dashboardLines({
    title: "Local development",
    columns: [
      { id: "nexeloq", label: "Nexeloq" },
      { id: "finance", label: "Finance" },
    ],
    services,
  }).join("\n");

  assert.match(output, /Nexeloq/u);
  assert.match(output, /Finance/u);
  assert.match(output, /✓ API — :4000/u);
});

test("keeps dashboard borders aligned and clips a long public URL", () => {
  const services = new Map([
    [
      "nexeloq-cloudflare",
      {
        column: "nexeloq",
        label: "Cloudflare",
        detail: "https://baseline-commit-message.trycloudflare.com",
        state: "ready",
      },
    ],
    [
      "finance-cloudflare",
      {
        column: "finance",
        label: "Cloudflare",
        detail: "https://enhancement-preview.trycloudflare.com",
        state: "ready",
      },
    ],
  ]);
  const output = dashboardLines({
    title: "Local development",
    columns: [
      { id: "nexeloq", label: "Nexeloq" },
      { id: "finance", label: "Finance" },
    ],
    services,
    colors: true,
  });
  const visibleLines = output.map((line) =>
    line.replace(/\x1B\[[0-?]*[ -/]*[@-~]/gu, ""),
  );

  assert.ok(
    visibleLines.every((line) => line.length === visibleLines[0]?.length),
  );
  assert.match(output.join("\n"), /\x1B\[32m✓\x1B\[0m/u);
  assert.match(output.join("\n"), /Cloudflare — https:\/\/baseline-com…/u);
});

test("keeps each local web URL complete for terminal link detection", () => {
  const services = new Map([
    [
      "nexeloq-web",
      {
        column: "nexeloq",
        label: "Web",
        detail: "http://localhost:3000",
        state: "ready",
      },
    ],
  ]);
  const output = dashboardLines({
    title: "Local development",
    columns: [{ id: "nexeloq", label: "Nexeloq" }],
    services,
  }).join("\n");

  assert.match(output, /✓ Web — http:\/\/localhost:3000\s+│/u);
});

test("uses concise line updates when output is not an interactive terminal", () => {
  const output = [];
  const dashboard = createDevTerminalDashboard({
    columns: [{ id: "nexeloq", label: "Nexeloq" }],
    stream: { isTTY: false, write: (line) => output.push(line) },
    interactive: false,
  });
  dashboard.register("api", {
    column: "nexeloq",
    label: "API",
    detail: ":4000",
  });
  dashboard.update("api", "starting", "Starting");
  dashboard.update("api", "ready", "Ready");

  assert.deepEqual(output, [
    "⠋ nexeloq · API — Starting\n",
    "✓ nexeloq · API — Ready\n",
  ]);
});

test("animates only while a service is starting", async () => {
  const output = [];
  const dashboard = createDevTerminalDashboard({
    columns: [{ id: "nexeloq", label: "Nexeloq" }],
    stream: { isTTY: true, write: (line) => output.push(line) },
    interactive: true,
    spinnerIntervalMs: 5,
  });
  dashboard.register("api", { column: "nexeloq", label: "API" });
  dashboard.update("api", "starting", "Starting");
  await new Promise((resolve) => setTimeout(resolve, 25));
  const animatedFrames = output.length;

  dashboard.update("api", "ready", "http://localhost:4000");
  const completedFrames = output.length;
  await new Promise((resolve) => setTimeout(resolve, 15));
  const idleFrames = output.length;
  dashboard.dispose();

  assert.ok(animatedFrames > 1);
  assert.equal(idleFrames, completedFrames);
});

test("preserves a failure excerpt when closing the live panel", () => {
  const output = [];
  const errors = [];
  const dashboard = createDevTerminalDashboard({
    columns: [{ id: "nexeloq", label: "Nexeloq" }],
    stream: { isTTY: true, write: (line) => output.push(line) },
    errorStream: { write: (line) => errors.push(line) },
    interactive: true,
  });
  dashboard.register("api", { column: "nexeloq", label: "API" });
  dashboard.render();
  dashboard.fail("api", new Error("did not become ready"), ["ERROR in api.ts"]);

  assert.match(output.at(-1), /ERROR in api.ts/u);
  assert.deepEqual(errors, []);
  dashboard.dispose();
  assert.match(output.join(""), /\x1B\[\?1049l/u);
  assert.match(errors.join(""), /ERROR in api.ts/u);
});

test("redraws a ready dashboard on resize without appending frames", () => {
  const output = [];
  const stream = Object.assign(new EventEmitter(), {
    isTTY: true,
    columns: 90,
    rows: 20,
    write: (frame) => output.push(frame),
  });
  const dashboard = createDevTerminalDashboard({
    stream,
    interactive: true,
    columns: [
      { id: "nexeloq", label: "Nexeloq" },
      { id: "finance", label: "Finance" },
    ],
  });
  dashboard.register("web", { column: "nexeloq", label: "Web" });
  dashboard.register("api", { column: "finance", label: "API" });
  dashboard.update("web", "ready", "http://localhost:3000");
  dashboard.update("api", "ready", "Готово 👩‍💻 網");
  dashboard.notice("Local services ready");
  assert.match(output[0], /\x1B\[\?1049h/u);
  assert.match(output.at(-1), /Nexeloq +│ Finance/u);

  for (const [columns, rows] of [
    [42, 12],
    [27, 4],
    [12, 1],
    [90, 20],
    [42, 12],
  ]) {
    Object.assign(stream, { columns, rows });
    const before = output.length;
    stream.emit("resize");
    assert.equal(output.length, before + 1);
    const frame = output.at(-1);
    assert.match(frame, /^\x1B\[H\x1B\[2J/u);
    assert.doesNotMatch(frame, /\x1B\[\d+A|\x1B\[\?1049h/u);
    const lines = stripVTControlCharacters(frame).split("\r\n");
    assert.ok(lines.length <= rows);
    assert.ok(lines.every((line) => stringWidth(line) < columns));
    if (columns === 42) {
      assert.match(frame, /Nexeloq +│\r\n/u);
      assert.match(frame, /Finance +│\r\n/u);
      assert.match(frame, /http:\/\/localhost:3000/u);
    }
  }

  const beforeDispose = output.length;
  dashboard.dispose();
  const cleanup = output.slice(beforeDispose).join("");
  assert.match(cleanup, /^\x1B\[\?25h\x1B\[\?1049l/u);
  assert.equal(cleanup.match(/Local services ready/gu)?.length, 1);
  assert.equal(stream.listenerCount("resize"), 0);
  const afterDispose = output.length;
  stream.emit("resize");
  dashboard.dispose();
  assert.equal(output.length, afterDispose);
});

test("captures only bounded diagnostic output from child processes", () => {
  const diagnostics = [];
  const capture = createOutputCapture({
    onDiagnostic: (line) => diagnostics.push(line),
  });
  capture.write("Webpack compiled successfully\nERROR in src/app.ts: TS2339\n");

  assert.deepEqual(diagnostics, ["ERROR in src/app.ts: TS2339"]);
  assert.equal(capture.recentLines().length, 2);
  assert.equal(isUsefulDiagnostic("(node:1) Warning: harmless"), false);
  assert.equal(isUsefulDiagnostic("Prisma schema loaded successfully"), false);
  assert.equal(
    isUsefulDiagnostic("Warning: cannot resolve optional source map"),
    false,
  );
  assert.equal(isUsefulDiagnostic("ERROR in src/app.ts: TS2339"), true);
  assert.equal(compactLine(" one\n two "), "one two");
});
