import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { MAX_LINES, buildMaps, domainOf, writeMaps } from "./domain-maps.mjs";

const D = "apps/api/src/domains/telegram/telegram-channels";
const E = "apps/api/src/domains/growth/mutual-promotion-folders";
const code = (id, label, source_file) => ({ id, label, source_file, file_type: "code" });
const graph = {
  nodes: [
    code("pub", "telegram-managed-post-publisher.service.ts", `${D}/telegram-managed-post-publisher.service.ts`),
    code("pubC", "TelegramManagedPostPublisherService", `${D}/telegram-managed-post-publisher.service.ts`),
    code("pubM", ".publishScheduledPost()", `${D}/telegram-managed-post-publisher.service.ts`),
    code("pubS", "telegram-managed-post-publisher.service.spec.ts", `${D}/telegram-managed-post-publisher.service.spec.ts`),
    code("pubX", "telegram-managed-post-publisher-already-published.spec.ts", `${D}/telegram-managed-post-publisher-already-published.spec.ts`),
    code("ctl", "telegram-publication-schedules.controller.ts", `${D}/telegram-publication-schedules.controller.ts`),
    code("vp", "vp-planner.service.ts", `${E}/vp-planner.service.ts`),
    code("shared", "index.ts", "packages/shared/src/index.ts"),
  ],
  links: [
    { source: "vp", target: "pubC", relation: "imports_from" },
    { source: "pubS", target: "pubC", relation: "imports_from" },
    { source: "pub", target: "shared", relation: "imports_from" },
  ],
};

function repoWith(files) {
  const repo = mkdtempSync(join(tmpdir(), "maps-repo-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  return repo;
}

test("domainOf maps domain paths and ignores everything else", () => {
  assert.equal(domainOf(`${D}/a.ts`), "telegram-channels");
  assert.equal(domainOf("apps/api/src/domains/growth/ads-channel-scope.ts"), "growth");
  assert.equal(domainOf("apps/web/src/a.ts"), null);
});

test("map answers where publication is scheduled and which tests cover it", () => {
  const repo = repoWith({
    [`${D}/telegram-publication-schedules.controller.ts`]: "@Controller('telegram-publication-schedules')\nexport class C {\n  @Post('assign')\n  async assign() {}\n}\n",
    [`${D}/telegram-managed-post-publisher.service.ts`]: "this.prisma.telegramManagedPost.update({})\ntx.postGroup.findMany({})",
  });
  const maps = buildMaps(graph, { repo, agents: "## Critical publication business rule\n\nVP deadlines are revenue-critical.\nNever hold the lane.\n\n## Next\nx", sha: "abcdef123" });
  const map = maps["telegram-channels"];
  assert.ok(map.split("\n").length <= MAX_LINES);
  assert.match(map, /telegram-publication-schedules\.controller\.ts \(1 routes\): POST \/telegram-publication-schedules\/assign assign:/);
  assert.match(map, /publisher\.service\*/, "service marked as covered by a spec (also via -suffix specs)");
  assert.match(map, /publish: telegram-managed-post-publisher\.service\.ts \(.*publishScheduledPost/);
  assert.match(map, /telegramManagedPost\(1\), postGroup\(1\)/);
  assert.match(map, /used by: mutual-promotion-folders\(1\)/);
  assert.match(map, /uses: packages\/shared\(1\)/);
  assert.match(map, /VP deadlines are revenue-critical\. Never hold the lane\./);
});

test("a domain with hundreds of files stays within the line budget", () => {
  const nodes = Array.from({ length: 600 }, (_, i) => code(`n${i}`, `file-${i}.service.ts`, `${D}/telegram-topic${i % 90}-file-${i}.service.ts`));
  const map = buildMaps({ nodes, links: [] }, { repo: mkdtempSync(join(tmpdir(), "maps-empty-")) })["telegram-channels"];
  assert.ok(map.split("\n").length <= MAX_LINES);
});

test("writeMaps writes one file per domain under graphify-out/maps", () => {
  const repo = repoWith({ "graphify-out/graph.json": JSON.stringify(graph) });
  const res = writeMaps(repo, { sha: "abc" });
  assert.equal(res.count, 2);
  assert.match(readFileSync(join(repo, "graphify-out/maps/telegram-channels.md"), "utf8"), /^# Domain map: telegram-channels/);
  assert.equal(writeMaps(mkdtempSync(join(tmpdir(), "maps-none-"))).status, "error");
});
