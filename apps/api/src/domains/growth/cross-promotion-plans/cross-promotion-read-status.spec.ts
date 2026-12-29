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

it('shows partner activity and transitions between scheduled and active', () => {
  expect(
    readPromotionStatus({
      ...active,
      liveOwn: false,
      hasPartnerPlacements: true,
    }),
  ).toBe('ACTIVE');
  expect(
    readPromotionStatus({
      ...active,
      liveOwn: false,
      hasPartnerPlacements: true,
      activePlacement: false,
    }),
  ).toBe('SCHEDULED');
  expect(
    readPromotionStatus({
      ...active,
      status: 'SCHEDULED',
      liveOwn: false,
      hasPartnerPlacements: true,
    }),
  ).toBe('ACTIVE');
});

it('keeps an active promotion visible when its own exits were explicitly deferred', () => {
  expect(
    readPromotionStatus({
      ...active,
      liveOwn: false,
      activePlacement: false,
      partnerOnlyActive: true,
    }),
  ).toBe('ACTIVE');
});
