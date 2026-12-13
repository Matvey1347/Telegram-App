type HoldRow = { id: string; planId: string; heldUntil: Date };
type HoldWhere = {
  id?: string;
  planId?: string;
  heldUntil?: { lt?: Date; gte?: Date };
};

/**
 * In-memory stand-in for the plan hold table and for the row lock of a plan.
 * `workspaceOf` names the workspace of a plan that exists; `models` are the
 * other tables the code under test reads.
 */
export function planHoldTable(
  workspaceOf: (planId: string) => string | undefined,
  models: Record<string, unknown> = {},
) {
  const rows: HoldRow[] = [];
  /** What the service did, in order. */
  const events: string[] = [];
  let sequence = 0;
  const matches = (where: HoldWhere) => (row: HoldRow) =>
    (where.id === undefined || row.id === where.id) &&
    (where.planId === undefined || row.planId === where.planId) &&
    (!where.heldUntil?.lt || row.heldUntil < where.heldUntil.lt) &&
    (!where.heldUntil?.gte || row.heldUntil >= where.heldUntil.gte);
  const prisma = {
    ...models,
    crossPromotionPlanHold: {
      create: ({ data }: { data: Omit<HoldRow, 'id'> }) => {
        const row = { id: `hold-${(sequence += 1)}`, ...data };
        rows.push(row);
        events.push(`mark ${row.planId}`);
        return Promise.resolve({ id: row.id });
      },
      deleteMany: jest.fn(({ where }: { where: HoldWhere }) => {
        const gone = rows.filter(matches(where));
        gone.forEach((row) => rows.splice(rows.indexOf(row), 1));
        return Promise.resolve({ count: gone.length });
      }),
      updateMany: jest.fn(
        ({ where, data }: { where: HoldWhere; data: Partial<HoldRow> }) => {
          const found = rows.filter(matches(where));
          found.forEach((row) => Object.assign(row, data));
          return Promise.resolve({ count: found.length });
        },
      ),
      findFirst: ({ where }: { where: HoldWhere }) =>
        Promise.resolve(rows.find(matches(where)) ?? null),
    },
    /** The only raw query: the row lock of the plan. */
    $queryRaw: jest.fn((_sql: unknown, planId: string, workspaceId: string) => {
      events.push(`lock ${planId}`);
      return Promise.resolve(
        workspaceOf(planId) === workspaceId ? [{ id: planId }] : [],
      );
    }),
    /** The only raw statement: how long to wait for that lock. */
    $executeRaw: (sql: readonly string[]) => {
      events.push(sql.join('?').trim());
      return Promise.resolve(0);
    },
    $transaction: jest.fn(
      <T>(run: (tx: unknown) => Promise<T>, options?: unknown): Promise<T> => {
        events.push(`begin ${JSON.stringify(options)}`);
        return run(tx);
      },
    ),
  };
  /** The connection of the transaction: not the client it was opened from. */
  const tx: unknown = Object.create(prisma);
  return { rows, events, prisma, tx };
}
