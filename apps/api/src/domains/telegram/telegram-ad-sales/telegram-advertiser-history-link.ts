import { normalizeClientLink } from '@telegram-system/shared';
import {
  Prisma,
  type TelegramAdPlacementStatus,
  type TelegramAdSaleStatus,
} from '@prisma/client';

type Placement = {
  status: TelegramAdPlacementStatus;
  scheduledAt: Date;
  publishedAt: Date | null;
  sale: { status: TelegramAdSaleStatus };
};
type Candidate = Omit<Placement, 'sale'> & {
  saleStatus: TelegramAdSaleStatus;
  text: string | null;
  buttonRows: Prisma.JsonValue;
};

function inviteKey(value: string) {
  const url = value.trim();
  if (/^tg:/i.test(url) && !/^tg:\/\/join\?invite=[\w-]+$/i.test(url))
    return null;
  const key = normalizeClientLink(url);
  return key && /^t\.me\/\+[\w-]+$/.test(key) ? key : null;
}

// Invite hashes are case sensitive. Keep trailing underscores and reject URL prefixes.
export function historyInvite(text: string | null, buttons: Prisma.JsonValue) {
  const keys = new Set<string>();
  const add = (url: string) => {
    const key = inviteKey(url);
    if (key) keys.add(key);
  };
  const pattern =
    /(?:^|[\s("'<>[\]])((?:https?:\/\/)?(?:t\.me|telegram\.me|telegram\.dog)\/(?:\+|joinchat\/)[\w-]+\/?|tg:\/\/join\?invite=[\w-]+)(?=[.,!;:]?(?:$|[\s)"'<>\]]))/gi;
  for (const match of (text ?? '').matchAll(pattern)) add(match[1]);
  if (Array.isArray(buttons)) {
    for (const row of buttons) {
      if (!Array.isArray(row)) continue;
      for (const button of row) {
        if (
          button &&
          typeof button === 'object' &&
          !Array.isArray(button) &&
          typeof button.url === 'string'
        )
          add(button.url);
      }
    }
  }
  return keys.size === 1 ? [...keys][0] : null;
}

/** Supplement the selected links in memory. An explicit placement link always wins. */
export async function addInviteHistory(
  db: Prisma.TransactionClient,
  workspaceId: string,
  links: { url: string; placements: Placement[] }[],
  now: Date,
) {
  const targets = new Map<string, Placement[]>();
  for (const link of links) {
    const key = inviteKey(link.url);
    if (key) targets.set(key, link.placements);
  }
  if (!targets.size) return;
  const ambiguous = await db.telegramAdvertiserLink.groupBy({
    by: ['normalizedUrl'],
    where: {
      workspaceId,
      normalizedUrl: { in: [...targets.keys()] },
      advertiserChannelId: { not: null },
    },
    having: { normalizedUrl: { _count: { gt: 1 } } },
  });
  for (const item of ambiguous) targets.delete(item.normalizedUrl);
  if (!targets.size) return;

  // One batch for this client's invites. Only fetch post content for candidate hashes.
  const patterns = [...targets.keys()].map(
    (key) => '%' + key.slice(6).replaceAll('_', '\\_') + '%',
  );
  const rows = await db.$queryRaw<Candidate[]>(Prisma.sql`
    SELECT p.status, p."scheduledAt", p."publishedAt", s.status AS "saleStatus",
           m.text, m."buttonRows"
    FROM "TelegramAdSalePlacement" p
    JOIN "TelegramAdSale" s ON s.id=p."telegramAdSaleId" AND s."workspaceId"=p."workspaceId"
    JOIN "TelegramManagedPost" m ON m.id=p."managedPostId" AND m."workspaceId"=p."workspaceId"
    WHERE p."workspaceId"=${workspaceId} AND p."advertiserLinkId" IS NULL
      AND s.status <> 'CANCELLED'
      AND (p.status IN ('PUBLISHED','COMPLETED') OR
           (p.status='SCHEDULED' AND p."scheduledAt" > ${now}))
      AND (m.text LIKE ANY(${patterns}::text[]) OR m."buttonRows"::text LIKE ANY(${patterns}::text[]))
  `);
  for (const { text, buttonRows, saleStatus, ...placement } of rows) {
    const key = historyInvite(text, buttonRows);
    if (key)
      targets.get(key)?.push({ ...placement, sale: { status: saleStatus } });
  }
}
