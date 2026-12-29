import { Prisma } from '@prisma/client';

/** Serialization and deadlock failures can come from Prisma or its driver at commit. */
export function isPrismaWriteConflict(error: unknown) {
  const known = error instanceof Prisma.PrismaClientKnownRequestError;
  if (known && error.code === 'P2034') return true;
  const failure = known ? error.meta?.driverAdapterError : error;
  const { cause } = (failure ?? {}) as {
    cause?: { kind?: string; originalCode?: string };
  };
  return (
    cause?.kind === 'TransactionWriteConflict' ||
    cause?.originalCode === '40P01'
  );
}
