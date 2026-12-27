import { Prisma, TelegramAdvertiserContactType } from '@prisma/client';

type AdvertiserIdentityInput = {
  workspaceId: string;
  username: string | null;
  phone: string | null;
  email: string | null;
  displayName: string | null | undefined;
  requireNoPeers?: boolean;
  advertiserId?: string;
  telegramUserId?: string | null;
};

type AdvertiserFinder = Pick<
  Prisma.TransactionClient['telegramAdvertiser'],
  'findFirst'
>;

/**
 * Resolves the one CRM card that should own a customer's sales and Telegram
 * history. Display names do not establish identity, even when no stronger
 * contact detail is available.
 */
export async function findCanonicalAdvertiser(
  advertiser: AdvertiserFinder,
  input: AdvertiserIdentityInput,
) {
  if (input.telegramUserId && !input.requireNoPeers) {
    const exact = await advertiser.findFirst({
      where: {
        workspaceId: input.workspaceId,
        crmPeers: { some: { telegramUserId: input.telegramUserId } },
        ...(input.advertiserId ? { id: input.advertiserId } : {}),
      },
      select: { id: true },
    });
    if (exact) return exact;
  }
  const identities: Prisma.TelegramAdvertiserWhereInput[] = [
    ...(input.username
      ? [
          {
            telegramUsername: {
              equals: input.username,
              mode: 'insensitive' as const,
            },
          },
          {
            contacts: {
              some: {
                type: TelegramAdvertiserContactType.TELEGRAM_USERNAME,
                normalizedValue: input.username,
              },
            },
          },
        ]
      : []),
    ...(input.phone
      ? [
          { phone: input.phone },
          {
            contacts: {
              some: {
                type: TelegramAdvertiserContactType.PHONE,
                normalizedValue: input.phone,
              },
            },
          },
        ]
      : []),
    ...(input.email
      ? [
          { email: { equals: input.email, mode: 'insensitive' as const } },
          {
            contacts: {
              some: {
                type: TelegramAdvertiserContactType.EMAIL,
                normalizedValue: input.email,
              },
            },
          },
        ]
      : []),
  ];
  if (!identities.length) return null;
  return advertiser.findFirst({
    where: { workspaceId: input.workspaceId, OR: identities,
      ...(input.requireNoPeers ? { crmPeers: { none: {} } } : {}),
      ...(input.telegramUserId ? { AND: [{ OR: [{ crmPeers: { none: {} } }, { crmPeers: { some: { telegramUserId: input.telegramUserId } } }] }] } : {}),
      ...(input.advertiserId ? { id: input.advertiserId } : {}) },
    select: { id: true },
    orderBy: [{ totalSalesCount: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
}
