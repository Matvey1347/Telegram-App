import { NotFoundException } from '@nestjs/common';
import { TelegramAdSalesDraftsService } from './telegram-ad-sales-drafts.service';

type Row = {
  id: string;
  workspaceId: string;
  createdByUserId: string;
  title: string | null;
  payload: unknown;
  updatedAt: number;
};

/** In-memory stand-in for the draft table honouring the where filters. */
function fixture(workspaces: Record<string, string>) {
  const rows: Row[] = [];
  let seq = 0;
  const match = (r: Row, w: Partial<Row>) =>
    Object.entries(w).every(([k, v]) => r[k as keyof Row] === v);
  const prisma = {
    telegramAdSaleDraft: {
      findMany: ({ where }: { where: Partial<Row> }) =>
        Promise.resolve(rows.filter((r) => match(r, where))),
      findFirst: ({ where }: { where: Partial<Row> }) =>
        Promise.resolve(rows.find((r) => match(r, where)) ?? null),
      create: ({ data }: { data: Omit<Row, 'id' | 'updatedAt'> }) => {
        const row = { ...data, id: `d${++seq}`, updatedAt: seq };
        rows.push(row);
        return Promise.resolve(row);
      },
      updateMany: ({
        where,
        data,
      }: {
        where: Partial<Row>;
        data: Partial<Row>;
      }) => {
        const hit = rows.filter((r) => match(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return Promise.resolve({ count: hit.length });
      },
      findUniqueOrThrow: ({ where }: { where: { id: string } }) =>
        Promise.resolve(rows.find((r) => r.id === where.id)),
      deleteMany: ({ where }: { where: Partial<Row> }) => {
        const hit = rows.filter((r) => match(r, where));
        hit.forEach((r) => rows.splice(rows.indexOf(r), 1));
        return Promise.resolve({ count: hit.length });
      },
    },
  };
  const service = new TelegramAdSalesDraftsService(
    prisma as never,
    {
      resolveWorkspaceIdForUser: (u: string) => Promise.resolve(workspaces[u]),
    } as never,
  );
  return { service, rows };
}

describe('ad sale drafts isolation', () => {
  const ws = { owner1: 'w1', owner2: 'w1', stranger: 'w2' };

  it('keeps two owners of one workspace from overwriting each other', async () => {
    const { service } = fixture(ws);
    const a = await service.create('owner1', { title: 'A', payload: { a: 1 } });
    const b = await service.create('owner2', { title: 'B', payload: { b: 1 } });
    expect(a.id).not.toBe(b.id);
    await service.create('owner1', { title: 'A2', payload: { a: 2 } });
    expect(await service.list('owner1')).toMatchObject([
      { id: a.id, title: 'A2' },
    ]);
    expect(await service.list('owner2')).toMatchObject([
      { id: b.id, title: 'B' },
    ]);
    await expect(
      service.update('owner2', a.id, { title: 'x', payload: {} }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.delete('owner2', a.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(await service.list('owner1')).toHaveLength(1);
  });

  it('hides drafts from another workspace', async () => {
    const { service } = fixture(ws);
    const a = await service.create('owner1', { title: 'A', payload: {} });
    expect(await service.list('stranger')).toEqual([]);
    await expect(
      service.update('stranger', a.id, { title: 'x', payload: {} }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.delete('stranger', a.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
