import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("queued checks recheck the load before starting", { skip: process.platform !== "darwin", timeout: 20000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "heavy-test-"));
  const marker = join(dir, "started");
  const env = { ...process.env, NEXELOQ_HEAVY_DIR: dir };
  const locks = ["heavy", "heavy-2"].map((lane) => spawn("/usr/bin/lockf", ["-s", "-k", join(dir, `${lane}.lock`), "/bin/sleep", "15"]));
  let check;
  try {
    await new Promise((resolve) => setTimeout(resolve, 500));
    writeFileSync(join(dir, "load-level.json"), '{"level":"ok"}');
    check = spawn("/bin/zsh", ["tools/agents/heavy.sh", "/usr/bin/touch", marker], { env });
    await new Promise((resolve) => setTimeout(resolve, 500));
    writeFileSync(join(dir, "load-level.json"), '{"level":"critical"}');
    locks.forEach((lock) => lock.kill());
    await new Promise((resolve) => setTimeout(resolve, 3000));
    assert.equal(existsSync(marker), false);
    writeFileSync(join(dir, "load-level.json"), '{"level":"ok"}');
    const result = await new Promise((resolve) => check.on("exit", resolve));
    assert.equal(result, 0);
    assert.equal(existsSync(marker), true);
  } finally {
    check?.kill();
    locks.forEach((lock) => lock.kill());
    rmSync(dir, { recursive: true, force: true });
  }
});
