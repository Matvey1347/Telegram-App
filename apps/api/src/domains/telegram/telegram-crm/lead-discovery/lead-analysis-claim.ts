import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../../../../prisma/prisma.service';
import { LEAD_DISCOVERY_VERSION } from './lead-analysis-version';

export type LeadAnalysisClaim = {
  id: string;
  workspaceId: string;
  sourceId: string;
  observationId: string;
  contentHash: string;
  bindingRevision: number;
  actorUserId: string;
  claimToken: string;
  durableRecovery?: boolean;
};

type LeadAnalysisBinding = { actorUserId: string; bindingRevision: number };

/** Claim exactly one existing, unpaid observation. Never recover or alter other work. */
export async function claimSelectedLeadAnalysis(
  prisma: PrismaService,
  workspaceId: string,
  sourceId: string,
  actorUserId: string,
  observationId: string,
  leaseMs: number,
): Promise<LeadAnalysisClaim | null> {
  const token = randomUUID();
  return prisma.$transaction(async (tx) => {
    const lock = await tx.$queryRaw<Array<{ acquired: boolean }>>(
      Prisma.sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${`lead-analysis:${workspaceId}:${sourceId}`}, 0)) AS acquired`,
    );
    if (!lock[0]?.acquired) return null;
    const rows = await tx.$queryRaw<LeadAnalysisClaim[]>(Prisma.sql`
      UPDATE "TelegramLeadAnalysisQueue" q SET status='RUNNING', "claimToken"=${token}, "claimUntil"=CURRENT_TIMESTAMP + ${leaseMs} * INTERVAL '1 millisecond', "lastErrorCode"=NULL
      WHERE q.id=(SELECT q2.id FROM "TelegramLeadAnalysisQueue" q2
        JOIN "TelegramLeadObservation" o ON o.id=q2."observationId" AND o."workspaceId"=q2."workspaceId" AND o."sourceId"=q2."sourceId"
        JOIN "TelegramLeadSource" s ON s.id=q2."sourceId" AND s."workspaceId"=q2."workspaceId"
        JOIN "TelegramLeadAutoConfig" c ON c."sourceId"=s.id AND c."workspaceId"=s."workspaceId"
        WHERE q2."workspaceId"=${workspaceId} AND q2."sourceId"=${sourceId} AND q2."observationId"=${observationId}
          AND q2."actorUserId"=${actorUserId} AND s."monitoringActorUserId"=${actorUserId} AND s."monitoringState"='ACTIVE' AND c.enabled=true
          AND q2."bindingRevision"=s."bindingRevision" AND q2."contentHash"=o."contentHash"
          AND q2.status IN ('WAIT_AUTH_RECHECK','NEEDS_METADATA','NEEDS_MEDIA_ANALYSIS','NEEDS_REVIEW')
          AND o."originalStatus"='OBSERVED' AND o."reviewStatus"<>'REJECTED' AND o."expiresAt">CURRENT_TIMESTAMP
          AND o."candidateId" IS NULL AND o."classificationOperationId" IS NULL AND o."extractionOperationId" IS NULL
          AND o."classificationOperationDbId" IS NULL AND o."extractionOperationDbId" IS NULL
          AND NOT EXISTS (SELECT 1 FROM "AiOperation" a WHERE a."workspaceId"=o."workspaceId" AND a."businessObjectId"=o.id)
          AND NOT EXISTS (SELECT 1 FROM "TelegramLeadAnalysisQueue" active WHERE active."workspaceId"=${workspaceId} AND active."sourceId"=${sourceId} AND active.status='RUNNING')
        ORDER BY q2."createdAt",q2.id FOR UPDATE OF q2,o SKIP LOCKED LIMIT 1)
      RETURNING q.id,q."workspaceId",q."sourceId",q."observationId",q."contentHash",q."bindingRevision",q."actorUserId",q."claimToken"`);
    return rows[0] ?? null;
  });
}

/**
 * An immutable queue content hash plus a stage link committed with admission
 * proves that a settled operation belongs to DIFFERENT historical material.
 * Legacy random operation IDs without that association prove nothing.
 */
// Database canonical JSON is the same for admission and subsequent proof.
// This excludes instructions, provider/model, mode and version; metadata-only
// contentHash changes cannot create a new billable text input.
const materialInputHash = Prisma.sql`
  encode(sha256(convert_to(jsonb_build_array(o.text, o.links)::text,'UTF8')),'hex')
`;

const previousContentReceipt = Prisma.sql`
  a.status IN ('SUCCEEDED','FAILED','RECONCILED') AND a.mode='AUTOMATIC'
  AND EXISTS (
    SELECT 1 FROM "TelegramLeadAnalysisQueue" previous
    WHERE previous."workspaceId"=q."workspaceId" AND previous."sourceId"=q."sourceId"
      AND previous."observationId"=o.id AND previous."contentHash"<>o."contentHash"
      AND previous."actorUserId"=a."actorUserId"
      AND previous."analysisInputHash" IS NOT NULL
      AND previous."analysisInputHash"<>${materialInputHash}
      AND ((a.category='LEAD_AD_CLASSIFICATION' AND a."operationId"=previous."classificationOperationId")
        OR (a.category='LEAD_CONTACT_EXTRACTION' AND a."operationId"=previous."extractionOperationId"))
  )
`;

const noUnmatchedFreshPaid = Prisma.sql`
  NOT EXISTS (SELECT 1 FROM "AiOperation" a
    WHERE a."workspaceId"=q."workspaceId" AND a."businessObjectId"=o.id
      AND NOT (a.status='FAILED' AND a."pricingStatus"='NOT_SENT')
      AND NOT COALESCE((${previousContentReceipt}), false))
`;

/**
 * Stage links may outlive ledger retention. A missing receipt is not evidence
 * of NOT_SENT for the same material (or an unresolved/unknown old binding).
 * Exact read-only replay of a surviving current receipt is separate.
 */
const noUnprovenMissingStage = Prisma.sql`
  NOT EXISTS (SELECT 1 FROM "TelegramLeadAnalysisQueue" previous
    WHERE previous."workspaceId"=q."workspaceId" AND previous."sourceId"=q."sourceId"
      AND previous."observationId"=o.id
      AND (previous.status<>'COMPLETED'
        OR previous."analysisInputHash" IS NULL
        OR previous."analysisInputHash"=${materialInputHash}
        OR previous."contentHash"=o."contentHash")
      AND (
        (previous."classificationOperationId" IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM "AiOperation" receipt WHERE receipt."workspaceId"=q."workspaceId"
            AND receipt."businessObjectId"=o.id AND receipt."actorUserId"=previous."actorUserId"
            AND receipt.mode='AUTOMATIC' AND receipt.category='LEAD_AD_CLASSIFICATION'
            AND receipt."operationId"=previous."classificationOperationId"))
        OR (previous."extractionOperationId" IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM "AiOperation" receipt WHERE receipt."workspaceId"=q."workspaceId"
            AND receipt."businessObjectId"=o.id AND receipt."actorUserId"=previous."actorUserId"
            AND receipt.mode='AUTOMATIC' AND receipt.category='LEAD_CONTACT_EXTRACTION'
            AND receipt."operationId"=previous."extractionOperationId"))
      ))
`;

/**
 * Both the recovery update and the claim must prove each referenced receipt.
 * The gateway separately verifies the exact input fingerprint on replay.
 * Never use a missing stage ID to authorize another call when its outcome
 * could already have been paid.
 */
function durableReceiptProof() {
  const stage = (
    operationId: Prisma.Sql,
    operationDbId: Prisma.Sql,
    version: Prisma.Sql,
    category: string,
  ) => Prisma.sql`(${operationId} IS NULL OR (
    ${version}=${LEAD_DISCOVERY_VERSION} AND EXISTS (
      SELECT 1 FROM "AiOperation" a JOIN "AiOperationResult" r ON r."operationDbId"=a.id
      WHERE a."workspaceId"=q."workspaceId" AND a."operationId"=${operationId}
        AND (${operationDbId} IS NULL OR a.id=${operationDbId})
        AND a."actorUserId"=q."actorUserId" AND a."businessObjectId"=o.id
        AND a.mode='AUTOMATIC' AND a.category=${category}
        AND (a.status='SUCCEEDED' OR (a.status='RECONCILED' AND a."providerModel"=a.model))
        AND a."expiresAt">clock_timestamp() AND r.version=${LEAD_DISCOVERY_VERSION})))`;
  return Prisma.sql`
    (o."classificationOperationId" IS NOT NULL OR o."extractionOperationId" IS NOT NULL)
    AND ${stage(Prisma.sql`o."classificationOperationId"`, Prisma.sql`o."classificationOperationDbId"`, Prisma.sql`o."classificationVersion"`, 'LEAD_AD_CLASSIFICATION')}
    AND ${stage(Prisma.sql`o."extractionOperationId"`, Prisma.sql`o."extractionOperationDbId"`, Prisma.sql`o."extractionVersion"`, 'LEAD_CONTACT_EXTRACTION')}
    AND NOT EXISTS (SELECT 1 FROM "AiOperation" a
      WHERE a."workspaceId"=q."workspaceId" AND a."businessObjectId"=o.id
        AND NOT (a.status='FAILED' AND a."pricingStatus"='NOT_SENT')
        AND NOT COALESCE(
          (a.category='LEAD_AD_CLASSIFICATION' AND a."operationId"=o."classificationOperationId")
          OR (a.category='LEAD_CONTACT_EXTRACTION' AND a."operationId"=o."extractionOperationId")
          OR (${previousContentReceipt}), false))
  `;
}

const liveBinding = Prisma.sql`
  q."contentHash"=o."contentHash" AND q."bindingRevision"=s."bindingRevision"
  AND q."actorUserId"=s."monitoringActorUserId" AND s."monitoringState"='ACTIVE'
  AND c.enabled=true AND o."originalStatus"='OBSERVED' AND o."reviewStatus"<>'REJECTED'
  AND o."expiresAt">clock_timestamp()
  AND (q."analysisInputHash" IS NULL OR q."analysisInputHash"=${materialInputHash})
`;

const noUnresolvedOperation = Prisma.sql`
  NOT EXISTS (SELECT 1 FROM "AiOperation" a
    WHERE a."workspaceId"=q."workspaceId" AND a."businessObjectId"=o.id
      AND a.status IN ('RUNNING','UNKNOWN'))
`;

/** Claims one task atomically; uncertain work requires exact durable receipts. */
export async function claimLeadAnalysis(
  prisma: PrismaService,
  workspaceId: string,
  sourceId: string,
  leaseMs: number,
  binding: LeadAnalysisBinding,
): Promise<LeadAnalysisClaim | null> {
  const token = randomUUID();
  const proof = durableReceiptProof();
  return prisma.$transaction(async (tx) => {
    const lock = await tx.$queryRaw<Array<{ acquired: boolean }>>(
      Prisma.sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${`lead-analysis:${workspaceId}:${sourceId}`}, 0)) AS acquired`,
    );
    if (!lock[0]?.acquired) return null;
    const rows = await tx.$queryRaw<LeadAnalysisClaim[]>(Prisma.sql`
    WITH chosen AS (
      SELECT q.id, (${proof}) AS "durableRecovery",
        o."classificationOperationId" AS "classificationLink",
        o."extractionOperationId" AS "extractionLink"
      FROM "TelegramLeadAnalysisQueue" q
      JOIN "TelegramLeadObservation" o ON o.id=q."observationId" AND o."workspaceId"=q."workspaceId" AND o."sourceId"=q."sourceId"
      JOIN "TelegramLeadSource" s ON s.id=q."sourceId" AND s."workspaceId"=q."workspaceId"
      JOIN "TelegramLeadAutoConfig" c ON c."sourceId"=s.id AND c."workspaceId"=s."workspaceId"
      WHERE q."workspaceId"=${workspaceId} AND q."sourceId"=${sourceId}
        AND q."actorUserId"=${binding.actorUserId} AND q."bindingRevision"=${binding.bindingRevision}
        AND q.status='WAIT_AUTH_RECHECK' AND ${liveBinding} AND ${noUnresolvedOperation}
        AND ((o."processingStatus" NOT IN ('CLASSIFYING','EXTRACTING','UNKNOWN')
            AND o."classificationOperationId" IS NULL
            AND o."extractionOperationId" IS NULL AND ${noUnmatchedFreshPaid}
            AND ${noUnprovenMissingStage})
          OR (${proof}))
        AND NOT EXISTS (SELECT 1 FROM "TelegramLeadAnalysisQueue" active
          WHERE active."workspaceId"=${workspaceId} AND active."sourceId"=${sourceId} AND active.status='RUNNING')
      ORDER BY q."createdAt", q.id FOR UPDATE OF q SKIP LOCKED LIMIT 1
    )
    UPDATE "TelegramLeadAnalysisQueue" q
    SET status='RUNNING', "claimToken"=${token},
        "claimUntil"=(clock_timestamp() + ${leaseMs} * INTERVAL '1 millisecond'),
        "lastErrorCode"=NULL,
        "classificationOperationId"=COALESCE(chosen."classificationLink",q."classificationOperationId"),
        "extractionOperationId"=COALESCE(chosen."extractionLink",q."extractionOperationId")
    FROM chosen WHERE q.id=chosen.id
    RETURNING q.id, q."workspaceId", q."sourceId", q."observationId",
      q."contentHash", q."bindingRevision", q."actorUserId", q."claimToken", chosen."durableRecovery"`);
    return rows[0] ?? null;
  });
}

/** An expired attempt may have reached the provider; require reconciliation. */
export async function expireLeadAnalysisClaims(
  prisma: PrismaService,
  workspaceId: string,
  sourceId: string,
) {
  return prisma.$executeRaw(Prisma.sql`
    UPDATE "TelegramLeadAnalysisQueue"
    SET status='UNKNOWN', "claimToken"=NULL, "claimUntil"=NULL,
        "lastErrorCode"='LEAD_CLAIM_EXPIRED'
    WHERE "workspaceId"=${workspaceId} AND "sourceId"=${sourceId}
      AND status='RUNNING' AND "claimUntil" <= CURRENT_TIMESTAMP`);
}

/** Completion is fenced by both the token and its unexpired deadline. */
export async function finishLeadAnalysisClaim(
  prisma: PrismaService,
  claim: LeadAnalysisClaim,
  status:
    | 'COMPLETED'
    | 'UNKNOWN'
    | 'FAILED'
    | 'NEEDS_METADATA'
    | 'NEEDS_REVIEW'
    | 'NEEDS_MEDIA_ANALYSIS',
  errorCode: string | null = null,
) {
  return prisma.$executeRaw(Prisma.sql`
    UPDATE "TelegramLeadAnalysisQueue"
    SET status=${status}, "claimToken"=NULL, "claimUntil"=NULL,
        "lastErrorCode"=${errorCode}
    WHERE id=${claim.id} AND "workspaceId"=${claim.workspaceId}
      AND status='RUNNING' AND "claimToken"=${claim.claimToken}
      AND "claimUntil" > CURRENT_TIMESTAMP`);
}

/** Call while holding the source lock, in the same transaction as a result write. */
export async function lockLeadAnalysisClaim(
  tx: Prisma.TransactionClient,
  claim: LeadAnalysisClaim,
) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT q.id FROM "TelegramLeadAnalysisQueue" q
    JOIN "TelegramLeadSource" s ON s.id=q."sourceId" AND s."workspaceId"=q."workspaceId"
    JOIN "TelegramLeadObservation" o ON o.id=q."observationId" AND o."workspaceId"=q."workspaceId" AND o."sourceId"=q."sourceId"
    JOIN "TelegramLeadAutoConfig" c ON c."sourceId"=s.id AND c."workspaceId"=s."workspaceId"
    WHERE q.id=${claim.id} AND q."workspaceId"=${claim.workspaceId}
      AND q."sourceId"=${claim.sourceId} AND q."observationId"=${claim.observationId}
      AND q."actorUserId"=${claim.actorUserId} AND q."contentHash"=${claim.contentHash}
      AND q."bindingRevision"=${claim.bindingRevision} AND s."bindingRevision"=q."bindingRevision"
      AND s."monitoringActorUserId"=q."actorUserId" AND s."monitoringState"='ACTIVE'
      AND o."contentHash"=q."contentHash" AND o."originalStatus"='OBSERVED'
      AND o."expiresAt">clock_timestamp() AND o."reviewStatus"<>'REJECTED'
      AND c.enabled=true AND q.status='RUNNING' AND q."claimToken"=${claim.claimToken}
      AND q."claimUntil">clock_timestamp()
    FOR UPDATE OF q`);
  if (!rows.length) throw new ConflictException('LEAD_CLAIM_LOST');
}

/**
 * Called only inside the AI admission transaction, AFTER the fresh source and
 * claim fence. Commit the stage link with the ledger operation, never before it.
 * Even an old-content link cannot authorize paying for the same exact request.
 */
export async function bindFreshLeadAnalysisStage(
  tx: Prisma.TransactionClient,
  claim: LeadAnalysisClaim,
  stage: {
    category: 'LEAD_AD_CLASSIFICATION' | 'LEAD_CONTACT_EXTRACTION';
    operationId: string;
    fingerprints: {
      LEAD_AD_CLASSIFICATION: string[];
      LEAD_CONTACT_EXTRACTION: string[];
    };
  },
) {
  const column =
    stage.category === 'LEAD_AD_CLASSIFICATION'
      ? Prisma.sql`"classificationOperationId"`
      : Prisma.sql`"extractionOperationId"`;
  const rows = await tx.$queryRaw<
    Array<{ id: string; inputHash: string }>
  >(Prisma.sql`
    SELECT q.id, ${materialInputHash} AS "inputHash" FROM "TelegramLeadAnalysisQueue" q
    JOIN "TelegramLeadObservation" o ON o.id=q."observationId" AND o."workspaceId"=q."workspaceId" AND o."sourceId"=q."sourceId"
    WHERE q.id=${claim.id} AND q."workspaceId"=${claim.workspaceId}
      AND q."claimToken"=${claim.claimToken} AND q.status='RUNNING'
      AND q."claimUntil">clock_timestamp() AND q."contentHash"=o."contentHash" AND o.${column}=${stage.operationId}
      AND (q."analysisInputHash" IS NULL OR q."analysisInputHash"=${materialInputHash})
      AND ${noUnprovenMissingStage}
      AND NOT EXISTS (SELECT 1 FROM "AiOperation" a
        WHERE a."workspaceId"=q."workspaceId" AND a."businessObjectId"=o.id
          AND NOT (a.status='FAILED' AND a."pricingStatus"='NOT_SENT')
          AND (
            a.status IN ('RUNNING','UNKNOWN')
            OR (a.category=${stage.category} AND a.fingerprint IN (${Prisma.join(stage.fingerprints[stage.category])}))
            OR NOT COALESCE(
              (a.category='LEAD_AD_CLASSIFICATION' AND a."operationId"=o."classificationOperationId"
                AND a."operationId"=q."classificationOperationId" AND a."actorUserId"=q."actorUserId"
                AND (q."analysisInputHash"=${materialInputHash}
                  OR (q."analysisInputHash" IS NULL AND a.fingerprint IN (${Prisma.join(stage.fingerprints.LEAD_AD_CLASSIFICATION)}))))
              OR (a.category='LEAD_CONTACT_EXTRACTION' AND a."operationId"=o."extractionOperationId"
                AND a."operationId"=q."extractionOperationId" AND a."actorUserId"=q."actorUserId"
                AND (q."analysisInputHash"=${materialInputHash}
                  OR (q."analysisInputHash" IS NULL AND a.fingerprint IN (${Prisma.join(stage.fingerprints.LEAD_CONTACT_EXTRACTION)}))))
              OR (${previousContentReceipt}), false)))
  `);
  if (!rows.length)
    throw new ConflictException('LEAD_PAID_STAGE_ALREADY_EXISTS');
  const linked = await tx.telegramLeadAnalysisQueue.updateMany({
    where: {
      id: claim.id,
      workspaceId: claim.workspaceId,
      claimToken: claim.claimToken,
      status: 'RUNNING',
      contentHash: claim.contentHash,
    },
    data: {
      analysisInputHash: rows[0].inputHash,
      ...(stage.category === 'LEAD_AD_CLASSIFICATION'
        ? { classificationOperationId: stage.operationId }
        : { extractionOperationId: stage.operationId }),
    },
  });
  if (!linked.count) throw new ConflictException('LEAD_CLAIM_LOST');
}

/** Recover exact durable receipts, or explicitly reopen a known-safe unstarted failure. */
export async function recoverDurableLeadClaims(
  prisma: Pick<Prisma.TransactionClient, '$executeRaw'>,
  workspaceId: string,
  sourceId: string,
  binding: LeadAnalysisBinding,
  status: 'UNKNOWN' | 'FAILED' = 'UNKNOWN',
) {
  const knownUnstartedFailure =
    status === 'FAILED'
      ? Prisma.sql`OR (o."classificationOperationId" IS NULL AND o."extractionOperationId" IS NULL
      AND o."processingStatus" NOT IN ('CLASSIFYING','EXTRACTING','UNKNOWN')
      AND ${noUnmatchedFreshPaid} AND ${noUnprovenMissingStage})`
      : Prisma.empty;
  return prisma.$executeRaw(Prisma.sql`
    UPDATE "TelegramLeadAnalysisQueue" q
    SET status='WAIT_AUTH_RECHECK', "lastErrorCode"=NULL,
      "classificationOperationId"=COALESCE(o."classificationOperationId",q."classificationOperationId"),
      "extractionOperationId"=COALESCE(o."extractionOperationId",q."extractionOperationId")
    FROM "TelegramLeadObservation" o, "TelegramLeadSource" s, "TelegramLeadAutoConfig" c
    WHERE q."workspaceId"=${workspaceId} AND q."sourceId"=${sourceId} AND q.status=${status}
      AND q."actorUserId"=${binding.actorUserId} AND q."bindingRevision"=${binding.bindingRevision}
      AND o.id=q."observationId" AND o."workspaceId"=q."workspaceId" AND o."sourceId"=q."sourceId"
      AND s.id=q."sourceId" AND s."workspaceId"=q."workspaceId"
      AND c."sourceId"=s.id AND c."workspaceId"=s."workspaceId"
      AND ${liveBinding} AND ${noUnresolvedOperation}
      AND ((${durableReceiptProof()}) ${knownUnstartedFailure})`);
}
