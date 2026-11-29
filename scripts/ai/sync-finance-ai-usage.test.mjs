import assert from "node:assert/strict";
import test from "node:test";
import { syncFinanceAiUsage } from "./sync-finance-ai-usage.mjs";

const bot = { id: "finance-bot", workspaceId: "workspace" };
const receipt = { id: "receipt", estimatedCostMicros: 532, createdAt: new Date("2026-11-29T09:00:00Z"), status: "SUCCEEDED" };

function database(initial) {
  const receipts = new Map(initial.map((entry) => [entry.id, entry]));
  const writes = [];
  return {
    receipts,
    writes,
    telegramBotIntegration: { async findMany() { return [bot]; } },
    async $queryRaw(query) { return query.sql.includes("f.id >") ? [] : [...receipts.values()]; },
    aiUsageEvent: {
      async findMany({ where }) { return where.id.in.map((id) => receipts.get(id)).filter(Boolean); },
      async createMany({ data }) {
        writes.push(...data);
        for (const entry of data) receipts.set(entry.id, entry);
        return { count: data.length };
      },
    },
  };
}

test("copies existing evidence once and dry-run writes nothing", async () => {
  const local = database([receipt]);
  const production = database([]);
  const dryRun = await syncFinanceAiUsage(local, production, false);
  assert.equal(dryRun.totals[0].localToProduction.missing, 1);
  assert.equal(production.receipts.size, 0);
  const execution = await syncFinanceAiUsage(local, production, true);
  assert.equal(execution.totals[0].localToProduction.inserted, 1);
  assert.deepEqual(production.writes, [{ ...receipt, workspaceId: bot.workspaceId, botIntegrationId: bot.id }]);
  const repeat = await syncFinanceAiUsage(local, production, true);
  assert.equal(repeat.totals[0].localToProduction.inserted, 0);
  assert.equal(repeat.totals[0].productionToLocal.present, 1);
  assert.equal(local.writes.length, 0);
});

test("preserves the stored cost when the same receipt has conflicting evidence", async () => {
  const local = database([receipt]);
  const production = database([{ ...receipt, estimatedCostMicros: 72 }]);
  await assert.rejects(syncFinanceAiUsage(local, production, true), /Conflicting Finance receipt identity/);
  assert.equal(production.receipts.get(receipt.id).estimatedCostMicros, 72);
  assert.equal(production.writes.length, 0);
});
