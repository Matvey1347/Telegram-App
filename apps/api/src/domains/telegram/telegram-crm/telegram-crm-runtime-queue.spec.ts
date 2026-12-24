import type { TelegramCrmMtprotoUpdate } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import { CrmRuntimeQueue } from './telegram-crm-runtime-queue';

const upd = (n: number) =>
  ({ type: 'peer.activity', n }) as unknown as TelegramCrmMtprotoUpdate;
const limits = { accountLimit: 4, globalLimit: 6, batchLimit: 3 };

describe('CrmRuntimeQueue', () => {
  it('keeps arrival order and flushes batches', () => {
    const counter = { total: 0 };
    const q = new CrmRuntimeQueue(limits, counter);
    expect(q.enqueue(upd(1))).toBe('queued');
    expect(q.enqueue(upd(2))).toBe('queued');
    expect(q.enqueue(upd(3))).toBe('queued-full-batch');
    q.enqueue(upd(4));
    expect(q.flush()).toEqual([upd(1), upd(2), upd(3)]);
    expect(q.flush()).toEqual([upd(4)]);
    expect(q.flush()).toEqual([]);
    expect(counter.total).toBe(0);
  });

  it('drain returns everything in order and releases the budget', () => {
    const counter = { total: 0 };
    const q = new CrmRuntimeQueue(limits, counter);
    for (let i = 0; i < 4; i += 1) q.enqueue(upd(i));
    expect(q.drain()).toEqual([upd(0), upd(1), upd(2), upd(3)]);
    expect(q.length).toBe(0);
    expect(counter.total).toBe(0);
  });

  it('overflows at the account limit without mutating', () => {
    const counter = { total: 0 };
    const q = new CrmRuntimeQueue(limits, counter);
    for (let i = 0; i < 4; i += 1) q.enqueue(upd(i));
    expect(q.enqueue(upd(9))).toBe('overflow');
    expect(q.length).toBe(4);
    expect(counter.total).toBe(4);
  });

  it('overflows at the shared global limit', () => {
    const counter = { total: 0 };
    const a = new CrmRuntimeQueue(limits, counter);
    const b = new CrmRuntimeQueue(limits, counter);
    for (let i = 0; i < 4; i += 1) a.enqueue(upd(i));
    b.enqueue(upd(1));
    b.enqueue(upd(2));
    expect(b.enqueue(upd(3))).toBe('overflow');
    expect(counter.total).toBe(6);
  });

  it('restore puts a failed batch back first and re-counts it', () => {
    const counter = { total: 0 };
    const q = new CrmRuntimeQueue(limits, counter);
    q.enqueue(upd(1));
    q.enqueue(upd(2));
    const batch = q.flush();
    q.enqueue(upd(3));
    q.restore(batch);
    expect(counter.total).toBe(3);
    expect(q.flush()).toEqual([upd(1), upd(2), upd(3)]);
  });

  it('clear releases the global budget', () => {
    const counter = { total: 0 };
    const q = new CrmRuntimeQueue(limits, counter);
    q.enqueue(upd(1));
    q.enqueue(upd(2));
    q.clear();
    expect(q.length).toBe(0);
    expect(counter.total).toBe(0);
  });
});
