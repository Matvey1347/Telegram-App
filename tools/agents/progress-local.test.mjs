import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { get } from "node:http";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { createLocalServer } from "./progress-local.mjs";

test("local server updates snapshot history and restricts host and paths", async () => {
  const dir = mkdtempSync(join(tmpdir(), "progress-local-"));
  const snapDir = join(dir, "snapshots"), siteDir = join(dir, "site");
  mkdirSync(snapDir);
  const save = (name, at) => writeFileSync(join(snapDir, name), JSON.stringify({ at, tasks: [], spend: {} }));
  save("a.json", "2026-01-01T00:00:00Z");
  const server = createLocalServer({ siteDir, snapDir, stateDir: dir });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await (await fetch(`${url}/data/index.json`)).json()).length, 1);
    const page = await (await fetch(url)).text();
    assert.match(page, /Статусы из выбранного снимка/);
    assert.match(page, /status-overview-in_progress/);
    assert.match(page, /Последний локальный снимок/);
    assert.match(page, /Дата последнего опубликованного снимка неизвестна/);
    writeFileSync(join(dir, "site-publication.json"), JSON.stringify({ publishedAt: "2025-01-01T00:00:00Z", pending: { at: "2025-12-31T00:00:00Z", reason: "vercel-limit", signature: "SECRET_METADATA" } }));
    const failed = await (await fetch(url)).text();
    assert.match(failed, /Снимок на сайте от .*? · возраст \d+ ч/);
    assert.match(failed, /Исчерпан дневной лимит деплоев команды Vercel/);
    assert.match(failed, /Локальный снимок от .*? ожидает публикации/);
    assert.doesNotMatch(failed, /SECRET_METADATA/);
    writeFileSync(join(dir, "site-publication.json"), JSON.stringify({ publishedAt: "2025-01-01T00:00:00Z", pending: { at: "2025-12-31T00:00:00Z", reason: "deploy-failed" } }));
    assert.match(await (await fetch(url)).text(), /Ошибка деплоя Vercel/);
    writeFileSync(join(dir, "site-publication.json"), JSON.stringify({ publishedAt: "2026-01-01T00:00:00Z" }));
    assert.doesNotMatch(await (await fetch(url)).text(), /ожидает публикации/);
    assert.doesNotMatch(readFileSync(join(siteDir, "index.html"), "utf8"), /Статусы из выбранного снимка/);
    assert.doesNotMatch(readFileSync(join(siteDir, "index.html"), "utf8"), /Исчерпан дневной лимит деплоев команды Vercel/);
    const status = await new Promise((resolve, reject) => get(url, { headers: { host: "attacker.example" } }, (res) => { res.resume(); resolve(res.statusCode); }).on("error", reject));
    assert.equal(status, 403);
    assert.equal((await fetch(`${url}/.vercel/project.json`)).status, 404);
    const response = await fetch(`${url}/events`);
    const reader = response.body.getReader();
    await reader.read();
    save("b.json", "2026-01-02T00:00:00Z");
    assert.match(new TextDecoder().decode((await reader.read()).value), /data: changed/);
    assert.equal((await (await fetch(`${url}/data/index.json`)).json()).length, 2);
    const closed = new Promise((resolve) => server.close(resolve));
    assert.equal((await reader.read()).done, true);
    await closed;
  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("default local server leaves the production site untouched", () => {
  const dir = mkdtempSync(join(tmpdir(), "progress-isolation-"));
  try {
    mkdirSync(join(dir, "site"));
    writeFileSync(join(dir, "site", "index.html"), "production sentinel");
    execFileSync(process.execPath, ["--input-type=module", "-e", `import { createLocalServer } from './tools/agents/progress-local.mjs'; const server = createLocalServer(); server.close();`], { env: { ...process.env, NEXELOQ_AGENT_STATE: dir } });
    assert.equal(readFileSync(join(dir, "site", "index.html"), "utf8"), "production sentinel");
    assert.ok(readFileSync(join(dir, "site-local", "index.html"), "utf8").includes("<html"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
