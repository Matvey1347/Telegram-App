import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import test from "node:test";
import { readPendingAiReceiptBatch } from "./sync-local-ai-costs.mjs";

test("reads the first remaining receipt after a full batch is acknowledged", async () => {
  const receipts = Array.from({ length: 102 }, (_, index) => ({
    id: String(index).padStart(3, "0"),
    source: "LOCAL_UNSYNCED",
  }));
  const database = {
    aiOperation: {
      findMany: async ({ where, take, skip = 0 }) =>
        receipts
          .filter((row) => row.source === where.source && (!where.id || row.id > where.id.gt))
          .slice(skip, take + skip),
    },
  };

  const first = await readPendingAiReceiptBatch(database);
  assert.equal(first.length, 100);
  for (const row of first) row.source = "LOCAL_SYNCED";

  const rest = await readPendingAiReceiptBatch(database, first.at(-1).id);
  assert.deepEqual(rest.map(({ id }) => id), ["100", "101"]);
});

test("release check runs the changed-file release checks without AI reconciliation", () => {
  const directory = mkdtempSync(join(tmpdir(), "release-check-"));
  try {
    writeFileSync(join(directory, "node"), '#!/bin/sh\nprintf "%s\\n" "$@" > "$RELEASE_CHECK_ARGS"\n', { mode: 0o700 });
    writeFileSync(join(directory, "pnpm"), "#!/bin/sh\nexit 9\n", { mode: 0o700 });
    const command = JSON.parse(readFileSync("package.json", "utf8")).scripts["release:check"];
    const argsFile = join(directory, "args");
    const result = spawnSync("sh", ["-c", command], {
      env: { ...process.env, PATH: `${directory}:${process.env.PATH}`, RELEASE_CHECK_ARGS: argsFile },
    });
    assert.equal(result.status, 0);
    assert.equal(readFileSync(argsFile, "utf8"), "scripts/quality/check-changed.mjs\n--release\n");
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("release pushes do not require local AI reconciliation", () => {
  const directory = mkdtempSync(join(tmpdir(), "ai-sync-hook-"));
  try {
    writeFileSync(
      join(directory, "pnpm"),
      '#!/bin/sh\n[ "$1" = "ai:sync:check" ] || exit 9\nexit 7\n',
      { mode: 0o700 },
    );
    const options = {
      env: { ...process.env, PATH: `${directory}:${process.env.PATH}` },
      encoding: "utf8",
    };
    const hook = resolve(".githooks/pre-push");
    for (const branch of ["main", "master", "production", "feature"]) {
      assert.equal(
        spawnSync("sh", [hook], {
          ...options,
          input: `refs/heads/${branch} a refs/heads/${branch} b\n`,
        }).status,
        0,
      );
    }
  } finally {
    rmSync(directory, { recursive: true });
  }
});
