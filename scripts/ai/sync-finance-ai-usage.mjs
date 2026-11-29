import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(new URL("../../apps/api/package.json", import.meta.url));
const { Prisma, PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");

const fields = [
  "id", "feature", "provider", "model", "inputTokens", "cachedInputTokens",
  "outputTokens", "inputAudioTokens", "outputAudioTokens", "inputPriceMicrosPerMillion",
  "cachedInputPriceMicrosPerMillion", "outputPriceMicrosPerMillion", "pricingVersion",
  "estimatedCostMicros", "latencyMs", "status", "createdAt",
];

function sameReceipt(a, b) {
  return fields.every((field) => field === "createdAt"
    ? a.createdAt.getTime() === b.createdAt.getTime()
    : a[field] === b[field]);
}

async function transfer(from, to, bot, direction, execute) {
  const result = { examined: 0, present: 0, missing: 0, inserted: 0 };
  let cursor;
  for (;;) {
    const scope = Prisma.sql`
      FROM "FinanceAiUsage" f
      LEFT JOIN "FinanceProfile" p ON p.id = f."profileId" AND p."botIntegrationId" = ${bot.id}
      LEFT JOIN "TelegramBotUser" u ON u.id = p."telegramBotUserId"
      LEFT JOIN "TelegramBotRuntimeInstance" r ON r.id = COALESCE(f."runtimeInstanceId", u."runtimeInstanceId")
        AND r."botIntegrationId" = ${bot.id} AND r."workspaceId" = ${bot.workspaceId}
      WHERE f.provider = 'OPENAI' AND f.status IN ('SUCCEEDED', 'FAILED')
        AND (
          (f."workspaceId" = ${bot.workspaceId} AND f."botIntegrationId" = ${bot.id})
          OR ((f."workspaceId" = ${bot.workspaceId} OR f."workspaceId" IS NULL)
            AND (f."botIntegrationId" = ${bot.id} OR f."botIntegrationId" IS NULL)
            AND p.id IS NOT NULL)
        )
        ${direction === "up" ? Prisma.sql`AND r.environment = 'LOCAL'` : Prisma.empty}
        ${cursor ? Prisma.sql`AND f.id > ${cursor}` : Prisma.empty}
      ORDER BY f.id LIMIT 100
    `;
    const rows = await from.$queryRaw(Prisma.sql`
      SELECT ${Prisma.join(fields.map((field) => Prisma.raw(`f."${field}"`)))} ${scope}
    `);
    if (!rows.length) return result;
    cursor = rows.at(-1).id;
    result.examined += rows.length;
    const existing = await to.aiUsageEvent.findMany({
      where: { id: { in: rows.map(({ id }) => id) } },
      select: Object.fromEntries([...fields, "workspaceId", "botIntegrationId"].map((field) => [field, true])),
    });
    const known = new Map(existing.map((row) => [row.id, row]));
    const missing = [];
    for (const row of rows) {
      const existingRow = known.get(row.id);
      if (!existingRow) {
        missing.push({ ...row, workspaceId: bot.workspaceId, botIntegrationId: bot.id });
        continue;
      }
      const sameScope = (!existingRow.workspaceId || existingRow.workspaceId === bot.workspaceId)
        && (!existingRow.botIntegrationId || existingRow.botIntegrationId === bot.id);
      if (!sameScope || !sameReceipt(row, existingRow)) throw new Error("Conflicting Finance receipt identity");
      result.present++;
    }
    result.missing += missing.length;
    if (execute && missing.length) {
      // Aggregate-only copies carry no profile, user or runtime association, so
      // publishing a receipt cannot modify any consumer's entitlement counters.
      const { count } = await to.aiUsageEvent.createMany({ data: missing, skipDuplicates: true });
      result.inserted += count;
    }
  }
}

export async function syncFinanceAiUsage(local, production, execute) {
  const select = { id: true, workspaceId: true };
  const [localBots, productionBots] = await Promise.all([local, production].map((db) =>
    db.telegramBotIntegration.findMany({ where: { applicationType: "FINANCE" }, select }),
  ));
  const productionScopes = new Map(productionBots.map(({ id, workspaceId }) => [id, workspaceId]));
  const scopes = localBots.filter(({ id, workspaceId }) => productionScopes.get(id) === workspaceId);
  if (localBots.length && scopes.length !== localBots.length) throw new Error("Unmapped local Finance bot");
  const totals = [];
  for (const bot of scopes) {
    const localToProduction = await transfer(local, production, bot, "up", execute);
    const productionToLocal = await transfer(production, local, bot, "down", execute);
    totals.push({ localToProduction, productionToLocal });
  }
  return { mode: execute ? "execute" : "dry-run", scopes: scopes.length, totals };
}

async function main() {
  require("dotenv").config({ path: ".env", quiet: true });
  const mode = process.argv[2] ?? "--dry-run";
  const localUrl = process.env.DATABASE_URL;
  const productionUrl = process.env.DATABASE_URL_PRODUCTION;
  const localHosts = ["localhost", "127.0.0.1", "[::1]"];
  if (!["--dry-run", "--execute"].includes(mode)) throw new Error("Expected --dry-run or --execute");
  if (!localUrl || !productionUrl || !localHosts.includes(new URL(localUrl).hostname)
    || localHosts.includes(new URL(productionUrl).hostname)) throw new Error("Expected separate Compose and production databases");
  const [local, production] = [localUrl, productionUrl].map((connectionString) =>
    new PrismaClient({ adapter: new PrismaPg({ connectionString, connectionTimeoutMillis: 8000 }) }),
  );
  try {
    console.log(JSON.stringify(await syncFinanceAiUsage(local, production, mode === "--execute"), null, 2));
  } finally {
    await Promise.all([local.$disconnect(), production.$disconnect()]);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    const safe = ["Conflicting Finance receipt identity", "Unmapped local Finance bot", "Expected --dry-run or --execute", "Expected separate Compose and production databases"];
    console.error(safe.includes(error.message) ? error.message : "Finance receipt synchronization failed");
    process.exitCode = 1;
  });
}
