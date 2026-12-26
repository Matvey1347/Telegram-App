import { Prisma } from '@prisma/client';
import {
  CRM_BOARD_STATUSES,
  CRM_PRIORITY_STATUSES,
  CRM_NO_REPLY_DELAY_MS,
  type CrmInboxFacets,
} from '@telegram-system/shared';

const PRIORITY = [...CRM_PRIORITY_STATUSES];
import type { PrismaService } from '../../../prisma/prisma.service';

export async function readCrmInboxFacets(
  prisma: PrismaService,
  workspaceId: string,
  memberId?: string,
): Promise<CrmInboxFacets> {
  const now = new Date();
  const cutoff = new Date(now.getTime() - CRM_NO_REPLY_DELAY_MS);
  const rows = await prisma.$queryRaw<
    Array<{
      kind: string;
      key: string;
      name: string | null;
      color: string | null;
      emoji: string | null;
      count: number;
    }>
  >(Prisma.sql`
    WITH visible AS (
      SELECT c.id, c.state, c."contactId", c."telegramCrmPeerId", c."manualSalesStatus",
        c."lastOutboundAt", c."lastInboundAt", c."salesStatusChangedAt", c."unreadCount", c."ignoreInUnread",
        a."manualSalesStatus" AS "contactStatus",
        a."lastOutboundAt" AS "contactOutbound", a."lastInboundAt" AS "contactInbound",
        a."salesStatusChangedAt" AS "contactStatusChanged"
      FROM "TelegramCrmConversation" c
      LEFT JOIN "TelegramAdvertiser" a ON a.id = c."contactId" AND a."workspaceId" = c."workspaceId"
      WHERE c."workspaceId" = ${workspaceId} AND c.state IN ('ACTIVE', 'ARCHIVED')
      ${memberId === undefined ? Prisma.empty : Prisma.sql`AND a."ownerMemberId" = ${memberId}`}
    ), people AS (
      SELECT c."contactId", c.id AS dialog,
        CASE WHEN c."contactId" IS NULL THEN c."telegramCrmPeerId" END AS peer,
        CASE WHEN c."contactId" IS NULL THEN c."manualSalesStatus" ELSE c."contactStatus" END AS manual,
        CASE WHEN c."contactId" IS NULL THEN c."lastOutboundAt" ELSE c."contactOutbound" END AS outbound,
        CASE WHEN c."contactId" IS NULL THEN c."lastInboundAt" ELSE c."contactInbound" END AS inbound,
        CASE WHEN c."contactId" IS NULL THEN c."salesStatusChangedAt" ELSE c."contactStatusChanged" END AS changed,
        c."unreadCount" > 0 AND NOT c."ignoreInUnread" AS unread
      FROM visible c WHERE c.state = 'ACTIVE'
    ), local_tags AS (
      SELECT t.id, t.name, t.color, t.emoji
      FROM "TelegramAdvertiserTag" t
      WHERE t."workspaceId" = ${workspaceId} AND t."systemKey" IS NULL
    ), statuses AS (
      SELECT CASE
        WHEN p.manual = 'VIP' THEN 'UNCLASSIFIED'
        WHEN p.manual::text IN (${Prisma.join(PRIORITY)}) THEN p.manual::text
        WHEN p.manual IN ('CLOSED','DO_NOT_CONTACT') THEN 'CLOSED'
        WHEN EXISTS (SELECT 1 FROM "TelegramCrmConversation" s WHERE s."workspaceId" = ${workspaceId}
          AND (s."contactId" = p."contactId" OR (s."contactId" IS NULL AND s."telegramCrmPeerId" = p.peer))
          AND cardinality(s."scheduledTelegramMessageIds") > 0) THEN 'SCHEDULED'
        WHEN p.manual = 'HUMAN_REVIEW' THEN 'HUMAN_REVIEW'
        WHEN (p.manual = 'INTERESTED' OR p.manual IS NULL) AND p.outbound <= ${cutoff}
          AND (p.changed IS NULL OR p.changed <= ${cutoff})
          AND (p.inbound IS NULL OR p.inbound < p.outbound) THEN 'NO_REPLY'
        WHEN p.manual = 'INTERESTED' THEN 'INTERESTED'
        ELSE 'UNCLASSIFIED'
      END AS key, p.unread AND p.manual IS DISTINCT FROM 'VIP' AS unread,
      CASE WHEN (p.manual IS NULL OR p.manual = 'INTERESTED')
        AND p.outbound IS NOT NULL
        AND (p.inbound IS NULL OR p.inbound < p.outbound)
        THEN greatest(p.outbound, p.changed) + INTERVAL '72 hours'
      END AS "dueAt"
      FROM people p
    )
    SELECT 'status' AS kind, key, NULL::text AS name, NULL::text AS color, NULL::text AS emoji, count(*)::int AS count
    FROM statuses GROUP BY key
    UNION ALL
    SELECT 'unread', '', NULL, NULL, NULL, count(*)::int FROM statuses WHERE unread AND key NOT IN (${Prisma.join(PRIORITY)})
    UNION ALL
    SELECT 'archived', '', NULL, NULL, NULL, count(*)::int FROM visible WHERE state = 'ARCHIVED'
    UNION ALL
    SELECT 'transition', '', to_char(min("dueAt"), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), NULL, NULL, 0
    FROM statuses WHERE key IN ('INTERESTED', 'UNCLASSIFIED') AND "dueAt" > ${now}
    UNION ALL
    SELECT 'tag', t.id, t.name, t.color, t.emoji, (p.count + d.count)::int
    FROM local_tags t
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS count FROM "TelegramAdvertiserTagAssignment" ta
      JOIN people p ON p."contactId" = ta."advertiserId"
      WHERE ta."tagId" = t.id AND ta."workspaceId" = ${workspaceId}
    ) p ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS count FROM "TelegramCrmConversationTagAssignment" da
      JOIN people d ON d.dialog = da."conversationId" AND d."contactId" IS NULL
      WHERE da."tagId" = t.id AND da."workspaceId" = ${workspaceId}
    ) d ON true
  `);
  return {
    archived: rows.find(({ kind }) => kind === 'archived')?.count ?? 0,
    unread: rows.find(({ kind }) => kind === 'unread')?.count ?? 0,
    nextStatusAt: rows.find(({ kind }) => kind === 'transition')?.name ?? null,
    total: rows
      .filter(({ kind }) => kind === 'status')
      .reduce((sum, row) => sum + row.count, 0),
    statuses: Object.fromEntries(
      CRM_BOARD_STATUSES.map((key) => [
        key,
        rows.find((row) => row.kind === 'status' && row.key === key)?.count ??
          0,
      ]),
    ) as CrmInboxFacets['statuses'],
    tags: rows.flatMap(({ kind, key, name, color, emoji, count }) =>
      kind === 'tag' && name
        ? [{ id: key, name, color, count, emojiPresentation: emoji ? { type: 'unicode', value: emoji } : null }]
        : [],
    ),
  };
}
