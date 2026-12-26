import { applyUnsentChanges } from './cross-promotion-unsent-changes-apply';
import { BadRequestException } from '@nestjs/common';

const ref = (telegramChannelId: string, managedPostId: string) => ({
  publicationId: 'next',
  telegramChannelId,
  managedPostId,
});
const move = (c: string, p: string) => ({
  ...ref(c, p),
  from: new Date('2099-01-01T08:00:00Z'),
  to: new Date('2099-01-02T08:00:00Z'),
});
const ports = () => ({
  held: jest.fn().mockResolvedValue(true),
  move: jest.fn().mockResolvedValue(undefined),
  edit: jest.fn().mockResolvedValue(undefined),
});

describe('applyUnsentChanges', () => {
  it('reports the move-times limit separately from an unconfirmed Telegram request', async () => {
    const p = ports();
    p.move.mockRejectedValueOnce(new BadRequestException({
      code: 'TELEGRAM_POST_INVALID_SCHEDULE',
      params: { reason: 'MANAGED_POST_MOVE_TIMES_LIMIT' },
    }));
    const report = await applyUnsentChanges({ moves: [move('c1', 'p1')], edits: [] }, p);
    expect(report.failed[0]).toMatchObject({ error: 'MANAGED_POST_MOVE_TIMES_LIMIT' });
  });

  it('reports each channel on its own: one refusal does not undo the other', async () => {
    const p = ports();
    p.move.mockRejectedValueOnce(new Error('session=SECRET'));
    const report = await applyUnsentChanges(
      { moves: [move('c1', 'p1'), move('c2', 'p2')], edits: [] },
      p,
    );
    expect(report.moved.map((item) => item.managedPostId)).toEqual(['p2']);
    expect(report.failed).toEqual([
      expect.objectContaining({ managedPostId: 'p1', action: 'move' }),
    ]);
    expect(JSON.stringify(report)).not.toContain('SECRET');
  });

  it('edits every channel of a publication even after one failed', async () => {
    const p = ports();
    p.edit.mockRejectedValueOnce(new Error('x'));
    const report = await applyUnsentChanges(
      { moves: [], edits: [ref('c1', 'p1'), ref('c2', 'p2')] },
      p,
    );
    expect(p.edit).toHaveBeenCalledTimes(2);
    expect(report.edited).toHaveLength(1);
    expect(report.failed[0]).toMatchObject({ action: 'edit', managedPostId: 'p1' });
  });

  it('changes nothing once the claim was taken over', async () => {
    const p = ports();
    p.held.mockResolvedValue(false);
    const report = await applyUnsentChanges(
      { moves: [move('c1', 'p1')], edits: [ref('c1', 'p1')] },
      p,
    );
    expect(p.move).not.toHaveBeenCalled();
    expect(p.edit).not.toHaveBeenCalled();
    expect(report.failed).toHaveLength(2);
  });
});
