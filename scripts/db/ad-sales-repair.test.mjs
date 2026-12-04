import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseArgs, runRepair } from './ad-sales-repair.mjs';
const require = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const { Client } = require('pg');

test('repair defaults to dry-run; explicit write scope, confirmation and backup required', () => {
  assert.deepEqual(parseArgs([]), {});
  assert.throws(() => parseArgs(['--execute']));
  assert.throws(() => parseArgs(['--execute','--workspace','w','--backup','private','--confirm','REPAIR other']));
  assert.equal(parseArgs(['--execute','--workspace','w','--backup','private','--confirm','REPAIR w']).execute,true);
});

const connectionString = process.env.AD_SALES_REPAIR_TEST_DATABASE_URL;
test('PostgreSQL: classification, idempotent apply, cash preservation, scoped restore and stale rejection', { skip: !connectionString }, async () => {
  const target = new URL(connectionString);
  assert.ok(['localhost','127.0.0.1','[::1]'].includes(target.hostname), 'Tests must target a local database');
  assert.match(target.pathname, /^\/ad_sales_qa_[a-zA-Z0-9_]+$/, 'Tests require disposable ad_sales_qa_* database');
  const client = new Client({ connectionString });
  const schema = 'ad_sale_repair_' + randomUUID().replaceAll('-','');
  const directory = mkdtempSync(join(tmpdir(),'ad-sale-repair-'));
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA "${schema}"; SET search_path TO "${schema}"`);
    // Isolated schema with the exact fields/types consumed by the repair query.
    await client.query(`
      CREATE TABLE "Workspace" (id text PRIMARY KEY, timezone text);
      CREATE TABLE "Account" (id text PRIMARY KEY,"workspaceId" text,currency text);
      CREATE TABLE "TelegramAdSale" (id text PRIMARY KEY,"workspaceId" text,"settlementCurrency" text);
      CREATE TABLE "TelegramChannel" (id text PRIMARY KEY,"workspaceId" text);
      CREATE TABLE "Transaction" (id text PRIMARY KEY,"workspaceId" text,"accountId" text,amount numeric,currency text,
        "exchangeRateToPrimary" numeric,"amountInPrimaryCurrency" numeric,type text,date timestamp(3),"telegramChannelId" text,
        "deletedAt" timestamp(3),"updatedAt" timestamp(3));
      CREATE TABLE "TelegramAdSalePayment" (id text PRIMARY KEY,"workspaceId" text,status text,"transactionId" text,
        "accountId" text,"telegramAdSaleId" text,amount numeric,currency text,"exchangeRateToPrimary" numeric,
        "amountInPrimaryCurrency" numeric,"paidAt" timestamp(3),"updatedAt" timestamp(3));
      CREATE TABLE "TelegramAdSalePlacement" (id text PRIMARY KEY,"workspaceId" text,"telegramAdSaleId" text,
        "telegramChannelId" text,status text,"publishedAt" timestamp(3),"scheduledAt" timestamp(3),currency text DEFAULT 'PLN');
      CREATE TABLE "TelegramAdSalePaymentAllocation" (id text PRIMARY KEY,"workspaceId" text,
        "telegramAdSalePaymentId" text,"telegramAdSalePlacementId" text,amount numeric,currency text);
      INSERT INTO "Workspace" VALUES ('w','Europe/Warsaw'),('other','Europe/Warsaw');
      INSERT INTO "Account" VALUES ('a','w','PLN'),('oa','other','PLN');
      INSERT INTO "TelegramAdSale" VALUES ('s','w','PLN'),('os','other','PLN');
      INSERT INTO "TelegramChannel" VALUES ('c','w'),('c2','w'),('oc','other');
      INSERT INTO "TelegramAdSalePlacement" (id,"workspaceId","telegramAdSaleId","telegramChannelId",status,"publishedAt","scheduledAt") VALUES
        ('p1','w','s','c','SCHEDULED',NULL,'2026-12-02 23:30'),
        ('p2','w','s','c','PUBLISHED','2026-12-04 23:30','2026-12-02'),
        ('p3','w','s','c2','SCHEDULED',NULL,'2026-12-03'),
        ('p4','w','s','c','CANCELLED',NULL,'2026-12-03'),
        ('op','other','os','oc','SCHEDULED',NULL,'2026-12-03');
      INSERT INTO "Transaction"
        SELECT id,'w','a',100,'PLN',1,100,'income','2026-12-01',NULL,NULL,'2026-12-01'
        FROM unnest(ARRAY['one','two','partial','over','none','multi','cancel','conflict','deleted','void','manual']) id;
      UPDATE "Transaction" SET date='2026-11-30' WHERE id='conflict';
      UPDATE "Transaction" SET "deletedAt"='2026-12-02' WHERE id='deleted';
      INSERT INTO "Transaction" VALUES ('other','other','oa',100,'PLN',1,100,'income','2026-12-01',NULL,NULL,'2026-12-01');
      INSERT INTO "TelegramAdSalePayment"
        SELECT 'pay-'||id,'w',CASE WHEN id='void' THEN 'VOIDED' ELSE 'ACTIVE' END,id,
          'a','s',100,'PLN',1,100,'2026-12-01','2026-12-01'
        FROM "Transaction" WHERE id NOT IN ('manual','other');
      INSERT INTO "TelegramAdSalePayment" VALUES ('pay-other','other','ACTIVE','other','oa','os',100,'PLN',1,100,'2026-12-01','2026-12-01');
      INSERT INTO "TelegramAdSalePaymentAllocation" VALUES
        ('1','w','pay-one','p1',100,'PLN'),('2','w','pay-two','p1',50,'PLN'),('3','w','pay-two','p2',50,'PLN'),
        ('4','w','pay-partial','p1',50,'PLN'),('5','w','pay-over','p1',101,'PLN'),
        ('6','w','pay-multi','p1',50,'PLN'),('7','w','pay-multi','p3',50,'PLN'),
        ('8','w','pay-cancel','p4',100,'PLN'),('9','w','pay-conflict','p1',100,'PLN'),
        ('10','w','pay-deleted','p1',100,'PLN'),('11','w','pay-void','p1',100,'PLN'),
        ('12','other','pay-other','op',100,'PLN');
    `);
    const monetary = async () => (await client.query(`SELECT id,"accountId",amount,currency,date,"exchangeRateToPrimary","amountInPrimaryCurrency" FROM "Transaction" ORDER BY id`)).rows;
    const original = await monetary();
    const dry = await runRepair(client,{workspace:'w'});
    assert.equal(dry.before.repairable, 2);
    assert.equal(dry.before.multiDay, 1);
    assert.equal(dry.before.underallocated, 2);
    assert.equal(dry.before.overallocated, 1);
    assert.equal(dry.before.noAllocations, 1);
    assert.equal(dry.before.cashConflicts, 1);
    assert.equal(dry.changed, 0);
    assert.deepEqual(dry.before,dry.after);
    const backup=join(directory,'backup.json');
    const blocked=join(directory,'existing.json');
    writeFileSync(blocked,'not overwritten', { mode: 0o600 });
    await assert.rejects(runRepair(client,{workspace:'w',execute:true,backup:blocked}), /EEXIST/);
    assert.equal(readFileSync(blocked,'utf8'),'not overwritten');
    assert.equal((await runRepair(client,{workspace:'w'})).before.repairable,2);
    assert.equal((await runRepair(client,{workspace:'w',execute:true,backup})).changed,2);
    assert.deepEqual(await monetary(),original);
    assert.equal(statSync(backup).mode & 0o777, 0o600);
    assert.equal(JSON.parse(readFileSync(backup,'utf8')).entries.length, 2);
    assert.equal((await runRepair(client,{workspace:'w',execute:true,backup:join(directory,'second.json')})).changed,0);
    assert.deepEqual((await client.query('SELECT id FROM "Transaction" WHERE "telegramChannelId" IS NOT NULL ORDER BY id')).rows,[{id:'one'},{id:'two'}]);
    assert.equal((await runRepair(client,{workspace:'w',rollback:true,backup})).changed,2);
    assert.deepEqual(await monetary(),original);
    const stale=join(directory,'stale.json');
    await runRepair(client,{workspace:'w',execute:true,backup:stale});
    await client.query(`UPDATE "Transaction" SET "updatedAt"='2026-12-20' WHERE id='two'`);
    await assert.rejects(runRepair(client,{workspace:'w',rollback:true,backup:stale}),/Rollback source changed/);
    assert.equal((await client.query('SELECT count(*)::int AS count FROM "Transaction" WHERE "telegramChannelId" IS NOT NULL')).rows[0].count,2);
  } finally {
    await client.query(`DROP SCHEMA "${schema}" CASCADE`);
    await client.end();
    rmSync(directory,{recursive:true,force:true});
  }
});
