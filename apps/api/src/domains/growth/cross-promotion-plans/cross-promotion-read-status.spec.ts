import { readPromotionStatus } from './cross-promotion-read-status';

const active = {
  status: 'ACTIVE' as const,
  interrupted: false,
  ended: false,
  liveOwn: true,
  hasPartnerPlacements: false,
  activePlacement: true,
};

it('preserves interrupted, ended and ongoing promotion statuses', () => {
  expect(
    readPromotionStatus({ ...active, interrupted: true, ended: true }),
  ).toBe('DRAFT');
  expect(readPromotionStatus({ ...active, ended: true })).toBe('COMPLETED');
  expect(readPromotionStatus(active)).toBe('ACTIVE');
  expect(
    readPromotionStatus({ ...active, liveOwn: false, activePlacement: false }),
  ).toBe('DRAFT');
  expect(
    readPromotionStatus({
      ...active,
      status: 'SCHEDULED',
      activePlacement: false,
    }),
  ).toBe('SCHEDULED');
  expect(readPromotionStatus({ ...active, status: 'CANCELLED' })).toBe(
    'CANCELLED',
  );
});
