/**
 * A Serializable transaction that loses only at COMMIT: the pg adapter reports it with its own error,
 * not as Prisma's P2034.
 */
export function isCommitConflict(error: unknown) {
  if (!(error instanceof Error) || error.name !== 'DriverAdapterError')
    return false;
  const cause = error.cause as { kind?: unknown } | undefined;
  return cause?.kind === 'TransactionWriteConflict';
}
