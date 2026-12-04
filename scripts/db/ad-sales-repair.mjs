#!/usr/bin/env node
import { createRequire } from 'node:module';
import { writeFileSync, readFileSync, statSync, realpathSync, openSync, closeSync, fsyncSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve, sep } from 'node:path';

const require = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const { Client } = require('pg');

// No changes to money, account, payment dates, rates, or allocations. Recognition
// is a derived read model; only unambiguous legacy direct-channel metadata is repaired.
export const inventorySql = `
WITH audited AS (
  SELECT p.id AS payment_id, p."workspaceId" AS workspace_id, p.status::text AS status,
    t.id AS transaction_id, t."updatedAt"::text AS transaction_version,
    p."updatedAt"::text AS payment_version, t."telegramChannelId" AS old_channel,
    t."deletedAt" IS NOT NULL AS deleted_transaction,
    t.id IS NULL OR t."workspaceId" IS DISTINCT FROM p."workspaceId"
      OR sale."workspaceId" IS DISTINCT FROM p."workspaceId"
      OR ac."workspaceId" IS DISTINCT FROM p."workspaceId"
      OR EXISTS (SELECT 1 FROM "TelegramAdSalePaymentAllocation" a
        LEFT JOIN "TelegramAdSalePlacement" s ON s.id=a."telegramAdSalePlacementId"
        LEFT JOIN "TelegramChannel" c ON c.id=s."telegramChannelId"
        WHERE a."telegramAdSalePaymentId"=p.id AND (
          a."workspaceId" IS DISTINCT FROM p."workspaceId"
          OR s."workspaceId" IS DISTINCT FROM p."workspaceId"
          OR s."telegramAdSaleId" IS DISTINCT FROM p."telegramAdSaleId"
          OR c."workspaceId" IS DISTINCT FROM p."workspaceId"
          OR a.currency IS DISTINCT FROM p.currency OR s.currency IS DISTINCT FROM p.currency OR a.amount <= 0
        )) AS broken,
    t."accountId" IS DISTINCT FROM p."accountId" OR t.date IS DISTINCT FROM p."paidAt"
      OR t.amount IS DISTINCT FROM p.amount OR p.amount <= 0
      OR t.currency IS DISTINCT FROM p.currency OR ac.currency IS DISTINCT FROM p.currency
      OR sale."settlementCurrency" IS DISTINCT FROM p.currency
      OR t."exchangeRateToPrimary" IS DISTINCT FROM p."exchangeRateToPrimary"
      OR t."amountInPrimaryCurrency" IS DISTINCT FROM p."amountInPrimaryCurrency"
      OR t.type::text IS DISTINCT FROM 'income' AS cash_conflict,
    x.allocations, x.channels, x.channel_id, x.allocated < p.amount AS underallocated,
    x.allocated > p.amount AS overallocated, x.ineligible, x.recognition_days,
    x.recognition_days=1 AND x.day IS DISTINCT FROM
      (t.date AT TIME ZONE 'UTC' AT TIME ZONE w.timezone)::date AS single_day_mismatch
  FROM "TelegramAdSalePayment" p
  JOIN "Workspace" w ON w.id=p."workspaceId"
  LEFT JOIN "Transaction" t ON t.id=p."transactionId"
  LEFT JOIN "Account" ac ON ac.id=p."accountId"
  LEFT JOIN "TelegramAdSale" sale ON sale.id=p."telegramAdSaleId"
  CROSS JOIN LATERAL (
    SELECT count(a.id)::int AS allocations, count(DISTINCT s."telegramChannelId")::int AS channels,
      min(s."telegramChannelId") AS channel_id, coalesce(sum(a.amount),0) AS allocated,
      count(*) FILTER (WHERE s."publishedAt" IS NULL AND s.status::text IN ('CANCELLED','MISSED'))::int AS ineligible,
      count(DISTINCT (coalesce(s."publishedAt",s."scheduledAt") AT TIME ZONE 'UTC' AT TIME ZONE w.timezone)::date)::int AS recognition_days,
      min((coalesce(s."publishedAt",s."scheduledAt") AT TIME ZONE 'UTC' AT TIME ZONE w.timezone)::date) AS day
    FROM "TelegramAdSalePaymentAllocation" a
    LEFT JOIN "TelegramAdSalePlacement" s ON s.id=a."telegramAdSalePlacementId"
    WHERE a."telegramAdSalePaymentId"=p.id
  ) x
  WHERE ($1::text IS NULL OR p."workspaceId"=$1)
)
SELECT *, (status='ACTIVE' AND NOT deleted_transaction AND NOT broken AND NOT cash_conflict
  AND NOT underallocated AND NOT overallocated AND ineligible=0 AND channels=1
  AND old_channel IS NULL) AS repairable
FROM audited ORDER BY payment_id
`;

export function summarize(rows) {
  const count = predicate => rows.filter(predicate).length;
  return {
    payments: rows.length,
    active: count(r => r.status === 'ACTIVE'),
    voided: count(r => r.status === 'VOIDED'),
    deletedTransactions: count(r => r.deleted_transaction),
    brokenLinks: count(r => r.broken),
    cashConflicts: count(r => r.cash_conflict),
    singleDay: count(r => r.recognition_days === 1),
    singleDayMismatch: count(r => r.single_day_mismatch),
    multiDay: count(r => r.recognition_days > 1),
    underallocated: count(r => r.underallocated),
    overallocated: count(r => r.overallocated),
    noAllocations: count(r => r.allocations === 0),
    ineligible: count(r => r.ineligible > 0),
    repairable: count(r => r.repairable),
  };
}

async function inventory(client, workspace) {
  return (await client.query(inventorySql, [workspace])).rows;
}

export async function runRepair(client, { workspace = null, execute = false, backup, rollback = false } = {}) {
  if ((execute || rollback) && (!workspace || !backup)) throw new Error('Writes require workspace and private backup path.');
  if (execute && rollback) throw new Error('Choose apply or rollback.');
  if (execute || rollback) {
    const root = realpathSync(fileURLToPath(new URL('../..', import.meta.url)));
    const parent = realpathSync(dirname(resolve(backup)));
    if (parent === root || parent.startsWith(root + sep)) {
      throw new Error('Backup path must be outside the repository.');
    }
  }
  await client.query(execute || rollback ? 'BEGIN ISOLATION LEVEL SERIALIZABLE' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await client.query("SET LOCAL lock_timeout = '2s'");
    await client.query("SET LOCAL statement_timeout = '60s'");
    const current = await inventory(client, workspace);
    const before = summarize(current);
    let changed = 0;
    if (execute) {
      const entries = [];
      for (const row of current.filter(r => r.repairable)) {
        // Acquire and validate receipt/payment locks. Do not lock placements:
        // metadata repair must never contend with the publication lane.
        const locked = await client.query(`
          SELECT GREATEST(clock_timestamp() AT TIME ZONE 'UTC',
            t."updatedAt" + INTERVAL '1 millisecond')::timestamp(3)::text AS version
          FROM "Transaction" t JOIN "TelegramAdSalePayment" p ON p."transactionId"=t.id
          WHERE t.id=$1 AND p.id=$2 AND t."workspaceId"=$3 AND p."workspaceId"=$3
          AND t."updatedAt"=$4::timestamp AND p."updatedAt"=$5::timestamp FOR UPDATE OF p,t
        `, [row.transaction_id, row.payment_id, workspace, row.transaction_version, row.payment_version]);
        if (locked.rowCount !== 1) throw new Error('Concurrent modification; rerun dry-run.');
        entries.push({ transactionId: row.transaction_id, paymentId: row.payment_id, previousChannel: null,
          nextChannel: row.channel_id, paymentVersion: row.payment_version, previousVersion: row.transaction_version,
          appliedVersion: locked.rows[0].version });
      }
      // Fully durable, exclusive private backup BEFORE the first UPDATE. The
      // planned exact timestamp is written to the row, making rollback CAS
      // possible even after an uncertain commit. A failed apply leaves the
      // backup for manual inspection; it never overwrites an earlier backup.
      const fd = openSync(backup, 'wx', 0o600);
      try {
        writeFileSync(fd, JSON.stringify({ version: 1, workspace, entries }));
        fsyncSync(fd);
      } finally { closeSync(fd); }
      const directory = openSync(dirname(resolve(backup)), 'r');
      try { fsyncSync(directory); } finally { closeSync(directory); }
      for (const entry of entries) {
        const result = await client.query(`
          UPDATE "Transaction" SET "telegramChannelId"=$1,"updatedAt"=$5::timestamp
          WHERE id=$2 AND "workspaceId"=$3 AND "telegramChannelId" IS NULL AND "deletedAt" IS NULL
          AND "updatedAt"=$4::timestamp RETURNING "updatedAt"::text AS version
        `, [entry.nextChannel, entry.transactionId, workspace, entry.previousVersion, entry.appliedVersion]);
        if (result.rowCount !== 1 || result.rows[0].version !== entry.appliedVersion) throw new Error('Concurrent modification; rerun dry-run.');
      }
      changed = entries.length;
    } else if (rollback) {
      if ((statSync(backup).mode & 0o077) !== 0) throw new Error('Backup must be private (0600).');
      const saved = JSON.parse(readFileSync(backup, 'utf8'));
      if (saved.version !== 1 || saved.workspace !== workspace || !Array.isArray(saved.entries)) throw new Error('Invalid backup scope.');
      for (const row of saved.entries) {
        if (row.previousChannel !== null || !row.nextChannel) throw new Error('Invalid repair entry.');
        const result = await client.query(`
          UPDATE "Transaction" t SET "telegramChannelId"=NULL,"updatedAt"=GREATEST(clock_timestamp() AT TIME ZONE 'UTC', t."updatedAt"+INTERVAL '1 millisecond')
          FROM "TelegramAdSalePayment" p WHERE t.id=$1 AND p.id=$2 AND p."transactionId"=t.id
          AND t."workspaceId"=$3 AND p."workspaceId"=$3 AND t."telegramChannelId"=$4
          AND t."updatedAt"=$5::timestamp AND p."updatedAt"=$6::timestamp AND t."deletedAt" IS NULL
        `, [row.transactionId,row.paymentId,workspace,row.nextChannel,row.appliedVersion,row.paymentVersion]);
        if (result.rowCount !== 1) throw new Error('Rollback source changed; no records reverted.');
        changed++;
      }
    }
    const after = summarize(await inventory(client, workspace));
    await client.query('COMMIT');
    return { mode: execute ? 'apply' : rollback ? 'rollback' : 'dry-run', changed, before, after };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

export function parseArgs(args) {
  const options = {};
  for (let i=0; i<args.length; i++) {
    const arg = args[i];
    if (arg==='--execute') options.execute=true;
    else if (arg==='--rollback') options.rollback=true;
    else if (arg==='--workspace' || arg==='--backup' || arg==='--confirm') {
      const value=args[++i];
      if (!value || value.startsWith('--')) throw new Error('Missing option value.');
      options[arg.slice(2)]=value;
    } else throw new Error('Unsupported option.');
  }
  if (options.execute || options.rollback) {
    if (!options.workspace || !options.backup || options.confirm !== `${options.rollback ? 'ROLLBACK' : 'REPAIR'} ${options.workspace}`) {
      throw new Error('Writes require --workspace, --backup, and exact --confirm phrase.');
    }
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const connectionString = process.env.AD_SALES_REPAIR_DATABASE_URL;
  if (!connectionString) throw new Error('Provide AD_SALES_REPAIR_DATABASE_URL through a protected environment.');
  const client = new Client({ connectionString, application_name: 'ad-sales-repair' });
  try {
    await client.connect();
    console.log(JSON.stringify(await runRepair(client, options), null, 2));
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    // Database client errors can contain connection details or private row data.
    console.error('Repair aborted; no successful commit reported.', error.code ? `Code: ${error.code}` : '');
    process.exitCode = 1;
  });
}
