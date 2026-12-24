import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/**
 * Postings take FOR SHARE on the account row and recheck the currency they read
 * earlier. It pairs with the FOR UPDATE lock in AccountsService.update, so a
 * currency change and a posting can never interleave.
 */
export async function lockAccountCurrency(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  accounts: { id: string; currency: string }[],
) {
  const ids = [...new Set(accounts.map(({ id }) => id))].sort();
  for (const id of ids) {
    const [row] = await tx.$queryRaw<
      { currency: string }[]
    >`SELECT "currency" FROM "Account" WHERE "id" = ${id} FOR SHARE`;
    const expected = accounts.find((account) => account.id === id)!.currency;
    if (row?.currency !== expected) {
      throw new ConflictException('Account currency changed; reload and retry');
    }
  }
}
