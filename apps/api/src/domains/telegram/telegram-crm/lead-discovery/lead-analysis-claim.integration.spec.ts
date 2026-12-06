import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '../../../../prisma/prisma.service';
import {
  claimLeadAnalysis,
  expireLeadAnalysisClaims,
  finishLeadAnalysisClaim,
  recoverDurableLeadClaims,
} from './lead-analysis-claim';

const url = process.env.LEAD_CLAIM_TEST_DATABASE_URL;
const isolated = url ? describe : describe.skip;
const binding = { actorUserId: 'actor', bindingRevision: 1 };

isolated('lead analysis claims (isolated PostgreSQL)', () => {
  let first: PrismaClient;
  let second: PrismaClient;
  beforeAll(async () => {
    first = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    second = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    await first.$executeRawUnsafe(
      `CREATE TABLE "TelegramLeadObservation" (id TEXT PRIMARY KEY, "workspaceId" TEXT NOT NULL, "sourceId" TEXT NOT NULL, "processingStatus" TEXT NOT NULL DEFAULT 'PENDING',
        "contentHash" TEXT NOT NULL DEFAULT 'hash', text TEXT NOT NULL DEFAULT 'current material', links JSONB NOT NULL DEFAULT '[]'::jsonb,
        "originalStatus" TEXT NOT NULL DEFAULT 'OBSERVED',
        "reviewStatus" TEXT NOT NULL DEFAULT 'PENDING', "expiresAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP + INTERVAL '1 day',
        "classificationOperationId" TEXT, "classificationOperationDbId" TEXT, "classificationVersion" TEXT, classification JSONB,
        "extractionOperationId" TEXT, "extractionOperationDbId" TEXT,"extractionVersion" TEXT, extraction JSONB)`,
    );
    await first.$executeRawUnsafe(
      `CREATE TABLE "AiOperation" (id TEXT, "workspaceId" TEXT NOT NULL, "businessObjectId" TEXT, status TEXT NOT NULL,
         "operationId" TEXT, "actorUserId" TEXT, mode TEXT, category TEXT, "providerModel" TEXT, model TEXT, "pricingStatus" TEXT, fingerprint TEXT,
         "expiresAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP + INTERVAL '1 day')`,
    );
    await first.$executeRawUnsafe(
      `CREATE TABLE "AiOperationResult" ("operationDbId" TEXT, version TEXT)`,
    );
    await first.$executeRawUnsafe(
      `CREATE TABLE "TelegramLeadSource" (id TEXT, "workspaceId" TEXT, "bindingRevision" INTEGER DEFAULT 1, "monitoringActorUserId" TEXT DEFAULT 'actor', "monitoringState" TEXT DEFAULT 'ACTIVE')`,
    );
    await first.$executeRawUnsafe(
      `CREATE TABLE "TelegramLeadAutoConfig" ("workspaceId" TEXT,"sourceId" TEXT,enabled BOOLEAN DEFAULT true)`,
    );
    await first.$executeRawUnsafe(
      `INSERT INTO "TelegramLeadSource" (id, "workspaceId") VALUES ('s2','w2'),('s3','w3'),('s','w'),('uncertain-s','uncertain-w'),('recover-s','recover-w'),('fresh-s','fresh-w')`,
    );
    await first.$executeRawUnsafe(
      `INSERT INTO "TelegramLeadAutoConfig" ("workspaceId","sourceId") SELECT "workspaceId",id FROM "TelegramLeadSource"`,
    );
    await first.$executeRawUnsafe(
      `INSERT INTO "TelegramLeadObservation" (id,"workspaceId","sourceId") VALUES ('o2','w2','s2'),('o3','w3','s3'),('o4','w3','s3'),('o','w','s')`,
    );
    await first.$executeRaw`UPDATE "TelegramLeadObservation" SET "contentHash"='hash3' WHERE id='o3'`;
    await first.$executeRaw`UPDATE "TelegramLeadObservation" SET "contentHash"='hash4' WHERE id='o4'`;
    await first.$executeRawUnsafe(`CREATE TABLE "TelegramLeadAnalysisQueue" (
      id TEXT PRIMARY KEY, "workspaceId" TEXT NOT NULL, "sourceId" TEXT NOT NULL,
      "observationId" TEXT NOT NULL, "contentHash" TEXT NOT NULL,
      "bindingRevision" INTEGER NOT NULL, "actorUserId" TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'WAIT_AUTH_RECHECK',
      "classificationOperationId" TEXT, "extractionOperationId" TEXT, "analysisInputHash" TEXT,
      "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    const migration = readFileSync(
      resolve(
        process.cwd(),
        'prisma/migrations/20261101200000_lead_queue_claim/migration.sql',
      ),
      'utf8',
    );
    for (const statement of migration
      .split(';')
      .map((sql) => sql.trim())
      .filter(Boolean))
      await first.$executeRawUnsafe(statement);
  });
  afterAll(async () => {
    await first.$disconnect();
    await second.$disconnect();
  });
  it('does not claim a queued observation with an unknown AI operation', async () => {
    await first.$executeRaw`INSERT INTO "TelegramLeadObservation" (id, "workspaceId", "sourceId") VALUES ('uncertain-o', 'uncertain-w', 'uncertain-s')`;
    await first.$executeRaw`INSERT INTO "TelegramLeadAnalysisQueue" (id, "workspaceId", "sourceId", "observationId", "contentHash", "bindingRevision", "actorUserId") VALUES ('uncertain-q', 'uncertain-w', 'uncertain-s', 'uncertain-o', 'hash', 1, 'actor')`;
    await first.$executeRaw`INSERT INTO "AiOperation" ("workspaceId", "businessObjectId", status) VALUES ('uncertain-w', 'uncertain-o', 'UNKNOWN')`;
    expect(
      await claimLeadAnalysis(
        first as PrismaService,
        'uncertain-w',
        'uncertain-s',
        60_000,
        binding,
      ),
    ).toBeNull();
    const rows = await first.$queryRaw<
      Array<{ status: string }>
    >`SELECT status FROM "TelegramLeadAnalysisQueue" WHERE id='uncertain-q'`;
    expect(rows[0].status).toBe('WAIT_AUTH_RECHECK');
  });
  it('completes only the claimed workspace and source', async () => {
    await first.$executeRaw`INSERT INTO "TelegramLeadAnalysisQueue" (id, "workspaceId", "sourceId", "observationId", "contentHash", "bindingRevision", "actorUserId") VALUES ('q2', 'w2', 's2', 'o2', 'hash', 1, 'actor')`;
    expect(
      await claimLeadAnalysis(
        first as PrismaService,
        'w2',
        'other',
        60_000,
        binding,
      ),
    ).toBeNull();
    const claim = await claimLeadAnalysis(
      first as PrismaService,
      'w2',
      's2',
      60_000,
      binding,
    );
    expect(claim).not.toBeNull();
    expect(
      await finishLeadAnalysisClaim(
        second as PrismaService,
        claim!,
        'COMPLETED',
      ),
    ).toBe(1);
    expect(
      await finishLeadAnalysisClaim(
        first as PrismaService,
        claim!,
        'COMPLETED',
      ),
    ).toBe(0);
    expect(
      await claimLeadAnalysis(
        first as PrismaService,
        'w2',
        's2',
        60_000,
        binding,
      ),
    ).toBeNull();
  });
  it('serializes different observations of the same source across API instances', async () => {
    await first.$executeRaw`INSERT INTO "TelegramLeadAnalysisQueue" (id, "workspaceId", "sourceId", "observationId", "contentHash", "bindingRevision", "actorUserId") VALUES ('q3', 'w3', 's3', 'o3', 'hash3', 1, 'actor'), ('q4', 'w3', 's3', 'o4', 'hash4', 1, 'actor')`;
    const claims = await Promise.all([
      claimLeadAnalysis(first as PrismaService, 'w3', 's3', 60000, binding),
      claimLeadAnalysis(second as PrismaService, 'w3', 's3', 60000, binding),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(
      await finishLeadAnalysisClaim(
        first as PrismaService,
        claims.find(Boolean)!,
        'COMPLETED',
      ),
    ).toBe(1);
    expect(
      await claimLeadAnalysis(
        second as PrismaService,
        'w3',
        's3',
        60000,
        binding,
      ),
    ).not.toBeNull();
  });
  it('claims only once across clients and fences an expired owner without retry', async () => {
    await first.$executeRaw`INSERT INTO "TelegramLeadAnalysisQueue" (id, "workspaceId", "sourceId", "observationId", "contentHash", "bindingRevision", "actorUserId") VALUES ('q1', 'w', 's', 'o', 'hash', 1, 'actor')`;
    const [a, b] = await Promise.all([
      claimLeadAnalysis(first as PrismaService, 'w', 's', 60_000, binding),
      claimLeadAnalysis(second as PrismaService, 'w', 's', 60_000, binding),
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    const claim = (a ?? b)!;
    await first.$executeRaw`UPDATE "TelegramLeadAnalysisQueue" SET "claimUntil"=CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE id='q1'`;
    expect(
      await expireLeadAnalysisClaims(second as PrismaService, 'w', 's'),
    ).toBe(1);
    expect(
      await finishLeadAnalysisClaim(first as PrismaService, claim, 'COMPLETED'),
    ).toBe(0);
    expect(
      await claimLeadAnalysis(
        second as PrismaService,
        'w',
        's',
        60_000,
        binding,
      ),
    ).toBeNull();
    const rows = await first.$queryRaw<
      Array<{ status: string; lastErrorCode: string }>
    >`SELECT status, "lastErrorCode" FROM "TelegramLeadAnalysisQueue" WHERE id='q1'`;
    expect(rows[0]).toEqual({
      status: 'UNKNOWN',
      lastErrorCode: 'LEAD_CLAIM_EXPIRED',
    });
  });
  it('recovers only exact, currently bound durable receipts; legacy WAIT rows are fenced again at claim time', async () => {
    const fixtures = [
      [
        'valid-unknown',
        'UNKNOWN',
        'actor',
        'lead-discovery-v1',
        'SUCCEEDED',
        'hash',
      ],
      [
        'legacy-wait',
        'WAIT_AUTH_RECHECK',
        'actor',
        'lead-discovery-v1',
        'SUCCEEDED',
        'hash',
      ],
      [
        'wrong-actor',
        'UNKNOWN',
        'other',
        'lead-discovery-v1',
        'SUCCEEDED',
        'hash',
      ],
      ['wrong-version', 'UNKNOWN', 'actor', 'outdated', 'SUCCEEDED', 'hash'],
      [
        'uncertain-wait',
        'WAIT_AUTH_RECHECK',
        'actor',
        'lead-discovery-v1',
        'UNKNOWN',
        'hash',
      ],
      [
        'wrong-content',
        'UNKNOWN',
        'actor',
        'lead-discovery-v1',
        'SUCCEEDED',
        'changed',
      ],
      [
        'unmatched-paid',
        'UNKNOWN',
        'actor',
        'lead-discovery-v1',
        'SUCCEEDED',
        'hash',
      ],
      [
        'absent-operation',
        'UNKNOWN',
        'actor',
        'lead-discovery-v1',
        'SUCCEEDED',
        'hash',
      ],
    ];
    for (const [
      id,
      status,
      actor,
      version,
      operationStatus,
      hash,
    ] of fixtures) {
      await first.$executeRaw`INSERT INTO "TelegramLeadObservation"
        (id,"workspaceId","sourceId","processingStatus","classificationVersion","classificationOperationId","contentHash")
        VALUES (${id},'recover-w','recover-s','UNKNOWN','lead-discovery-v1',${id === 'absent-operation' ? null : id},${hash})`;
      await first.$executeRaw`INSERT INTO "TelegramLeadAnalysisQueue"
        (id,"workspaceId","sourceId","observationId","contentHash","bindingRevision","actorUserId",status)
        VALUES (${'q-' + id},'recover-w','recover-s',${id},'hash',1,'actor',${status})`;
      if (id === 'absent-operation') continue;
      await first.$executeRaw`INSERT INTO "AiOperation"
        (id,"workspaceId","businessObjectId",status,"operationId","actorUserId",mode,category,"pricingStatus")
        VALUES (${id},'recover-w',${id},${operationStatus},${id},${actor},'AUTOMATIC','LEAD_AD_CLASSIFICATION','PRICED')`;
      await first.$executeRaw`INSERT INTO "AiOperationResult" ("operationDbId",version) VALUES (${id},${version})`;
    }
    await first.$executeRaw`INSERT INTO "AiOperation"
      (id,"workspaceId","businessObjectId",status,"operationId","actorUserId",mode,category,"pricingStatus")
      VALUES ('other-paid','recover-w','unmatched-paid','SUCCEEDED','other-paid','actor','AUTOMATIC','LEAD_CONTACT_EXTRACTION','PRICED')`;
    // A predecessor could queue an already-applied classification whose
    // durable receipt was removed. It must not fall through ordinary routing.
    await first.$executeRaw`INSERT INTO "TelegramLeadObservation"
      (id,"workspaceId","sourceId","processingStatus","classificationOperationId","classificationVersion",classification)
      VALUES ('missing-receipt','recover-w','recover-s','CLASSIFIED','missing-receipt','lead-discovery-v1','{"classification":"ADVERTISEMENT"}'::jsonb)`;
    await first.$executeRaw`INSERT INTO "TelegramLeadAnalysisQueue"
      (id,"workspaceId","sourceId","observationId","contentHash","bindingRevision","actorUserId",status)
      VALUES ('q-missing-receipt','recover-w','recover-s','missing-receipt','hash',1,'actor','WAIT_AUTH_RECHECK')`;
    await first.$executeRaw`INSERT INTO "AiOperation"
      (id,"workspaceId","businessObjectId",status,"operationId","actorUserId",mode,category,"pricingStatus")
      VALUES ('missing-receipt','recover-w','missing-receipt','SUCCEEDED','missing-receipt','actor','AUTOMATIC','LEAD_AD_CLASSIFICATION','PRICED')`;

    expect(
      await recoverDurableLeadClaims(
        first as PrismaService,
        'recover-w',
        'recover-s',
        { ...binding, bindingRevision: 2 },
      ),
    ).toBe(0);
    expect(
      await recoverDurableLeadClaims(
        first as PrismaService,
        'recover-w',
        'recover-s',
        binding,
      ),
    ).toBe(1);
    const claims: string[] = [];
    for (let i = 0; i < 2; i++) {
      const claim = await claimLeadAnalysis(
        first as PrismaService,
        'recover-w',
        'recover-s',
        60_000,
        binding,
      );
      expect(claim?.durableRecovery).toBe(true);
      claims.push(claim!.observationId);
      expect(
        await finishLeadAnalysisClaim(
          first as PrismaService,
          claim!,
          'COMPLETED',
        ),
      ).toBe(1);
    }
    expect(claims.sort()).toEqual(['legacy-wait', 'valid-unknown']);
    expect(
      await claimLeadAnalysis(
        first as PrismaService,
        'recover-w',
        'recover-s',
        60_000,
        binding,
      ),
    ).toBeNull();
  });
  it('rejects unlinked paid PENDING work but allows a settled receipt bound to proven different content', async () => {
    for (const id of [
      'orphan',
      'edited',
      'same-content',
      'old-uncertain',
      'metadata-only',
      'unproven-material',
      'missing-ledger-same',
      'missing-ledger-unknown',
      'missing-ledger-distinct',
    ]) {
      await first.$executeRaw`INSERT INTO "TelegramLeadObservation"
        (id,"workspaceId","sourceId","contentHash") VALUES (${id},'fresh-w','fresh-s','current-hash')`;
      await first.$executeRaw`INSERT INTO "TelegramLeadAnalysisQueue"
        (id,"workspaceId","sourceId","observationId","contentHash","bindingRevision","actorUserId")
        VALUES (${'q-' + id},'fresh-w','fresh-s',${id},'current-hash',1,'actor')`;
      if (!id.startsWith('missing-ledger-'))
        await first.$executeRaw`INSERT INTO "AiOperation"
          (id,"workspaceId","businessObjectId",status,"operationId","actorUserId",mode,category,"pricingStatus")
          VALUES (${id},'fresh-w',${id},${id === 'old-uncertain' ? 'UNKNOWN' : 'SUCCEEDED'},${id},'actor','AUTOMATIC','LEAD_AD_CLASSIFICATION','PRICED')`;
      if (id !== 'orphan')
        await first.$executeRaw`INSERT INTO "TelegramLeadAnalysisQueue"
          (id,"workspaceId","sourceId","observationId","contentHash","bindingRevision","actorUserId",status,"classificationOperationId","analysisInputHash")
          VALUES (${'old-' + id},'fresh-w','fresh-s',${id},${id === 'same-content' ? 'current-hash' : 'old-hash'},0,'actor',${id === 'missing-ledger-unknown' ? 'UNKNOWN' : id === 'missing-ledger-distinct' ? 'COMPLETED' : 'SUPERSEDED'},${id},
            CASE WHEN ${id === 'unproven-material'} THEN NULL ELSE
              encode(sha256(convert_to(jsonb_build_array(${['metadata-only', 'missing-ledger-same'].includes(id) ? 'current material' : 'previous distinct material'}::text,'[]'::jsonb)::text,'UTF8')),'hex') END)`;
    }
    const accepted: string[] = [];
    for (let i = 0; i < 2; i++) {
      const claim = await claimLeadAnalysis(
        first as PrismaService,
        'fresh-w',
        'fresh-s',
        60_000,
        binding,
      );
      expect(claim?.durableRecovery).toBe(false);
      accepted.push(claim!.observationId);
      expect(
        await finishLeadAnalysisClaim(
          first as PrismaService,
          claim!,
          'COMPLETED',
        ),
      ).toBe(1);
    }
    expect(accepted.sort()).toEqual(['edited', 'missing-ledger-distinct']);
    expect(
      await claimLeadAnalysis(
        first as PrismaService,
        'fresh-w',
        'fresh-s',
        60_000,
        binding,
      ),
    ).toBeNull();
  });
});
