import { Prisma } from '@prisma/client';
import {
  CRM_BOARD_STATUSES,
  CRM_NO_REPLY_DELAY_MS,
  type CrmInboxFacets,
} from '@telegram-system/shared';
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
    WITH people AS (
      SELECT c."contactId", CASE WHEN c."contactId" IS NULL THEN c."telegramCrmPeerId" END AS peer,
        bool_or(c."unreadCount" > 0 AND NOT c."ignoreInUnread") AS unread
      FROM "TelegramCrmConversation" c
      LEFT JOIN "TelegramAdvertiser" a ON a.id = c."contactId" AND a."workspaceId" = c."workspaceId"
      WHERE c."workspaceId" = ${workspaceId} AND c.state = 'ACTIVE'
      ${memberId === undefined ? Prisma.empty : Prisma.sql`AND a."ownerMemberId" = ${memberId}`}
      GROUP BY 1, 2
    ), local_tags AS (
      SELECT t.id, t.name, t.color, t.emoji
      FROM "TelegramAdvertiserTag" t
      WHERE t."workspaceId" = ${workspaceId} AND t."systemKey" IS NULL
    ), statuses AS (
      SELECT CASE
        WHEN a."manualSalesStatus" IN ('CLOSED','DO_NOT_CONTACT') THEN 'CLOSED'
        WHEN EXISTS (SELECT 1 FROM "TelegramCrmConversation" s WHERE s."workspaceId" = ${workspaceId}
          AND (s."contactId" = a.id OR (s."contactId" IS NULL AND s."telegramCrmPeerId" = p.peer))
          AND cardinality(s."scheduledTelegramMessageIds") > 0) THEN 'SCHEDULED'
        WHEN a."manualSalesStatus" = 'HUMAN_REVIEW' THEN 'HUMAN_REVIEW'
        WHEN (a."manualSalesStatus" = 'INTERESTED' OR (a."manualSalesStatus" IS NULL)) AND a."lastOutboundAt" <= ${cutoff}
          AND (a."salesStatusChangedAt" IS NULL OR a."salesStatusChangedAt" <= ${cutoff})
          AND (a."lastInboundAt" IS NULL OR a."lastInboundAt" < a."lastOutboundAt") THEN 'NO_REPLY'
        WHEN a."manualSalesStatus" = 'INTERESTED' THEN 'INTERESTED'
        ELSE 'UNCLASSIFIED'
      END AS key,
      CASE WHEN (a."manualSalesStatus" IS NULL OR a."manualSalesStatus" = 'INTERESTED')
        AND a."lastOutboundAt" IS NOT NULL
        AND (a."lastInboundAt" IS NULL OR a."lastInboundAt" < a."lastOutboundAt")
        THEN greatest(a."lastOutboundAt", a."salesStatusChangedAt") + INTERVAL '72 hours'
      END AS "dueAt"
      FROM people p LEFT JOIN "TelegramAdvertiser" a ON a.id = p."contactId" AND a."workspaceId" = ${workspaceId}
    )
    SELECT 'status' AS kind, key, NULL::text AS name, NULL::text AS color, NULL::text AS emoji, count(*)::int AS count
    FROM statuses GROUP BY key
    UNION ALL
    SELECT 'unread', '', NULL, NULL, NULL, count(*)::int FROM people WHERE unread
    UNION ALL
    SELECT 'transition', '', to_char(min("dueAt"), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), NULL, NULL, 0
    FROM statuses WHERE key IN ('INTERESTED', 'UNCLASSIFIED') AND "dueAt" > ${now}
    UNION ALL
    SELECT 'tag', t.id, t.name, t.color, t.emoji, count(p."contactId")::int
    FROM local_tags t
    LEFT JOIN "TelegramAdvertiserTagAssignment" ta ON ta."tagId" = t.id AND ta."workspaceId" = ${workspaceId}
    LEFT JOIN people p ON p."contactId" = ta."advertiserId"
    GROUP BY t.id, t.name, t.color, t.emoji
  `);
  return {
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
