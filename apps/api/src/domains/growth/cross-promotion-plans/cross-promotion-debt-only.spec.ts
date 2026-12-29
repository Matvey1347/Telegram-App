import {
  isDebtOnlySchedule,
  isPartnerOnlyPlan,
} from './cross-promotion-debt-only';

const target = {
  telegramChannelId: 'target',
  promoId: 'promo',
  inviteLinkId: 'link',
};
const dto = () => ({
  kind: 'DIRECT_MUTUAL',
  targets: [target],
  publicationPost: {
    publisherPublications: [],
    publisherPlacements: [],
    partnerPostSource: 'PROMO',
    partnerPublications: [
      { id: 'partner', target, post: { text: 'Ready' }, placements: [] },
    ],
  },
  pendingPlacements: [
    {
      side: 'MINE',
      placements: [
        { telegramChannelId: 'own', scheduledAt: '2100-01-01T10:00:00Z' },
      ],
    },
  ],
});

it('recognizes only explicit own debt with ready partner content and matching link', () => {
  const ready = dto();
  expect(isDebtOnlySchedule(ready as never)).toBe(true);
  expect(isDebtOnlySchedule({ ...ready, pendingPlacements: [] } as never)).toBe(
    false,
  );
  expect(
    isDebtOnlySchedule({
      ...ready,
      pendingPlacements: [{ side: 'PARTNER', placements: [] }],
    } as never),
  ).toBe(false);
  expect(isPartnerOnlyPlan({ ...ready, kind: 'OWN_CHANNELS' } as never)).toBe(
    false,
  );
  expect(
    isPartnerOnlyPlan({
      ...ready,
      publicationPost: {
        ...ready.publicationPost,
        publisherPublications: [{ id: 'existing' }],
      },
    } as never),
  ).toBe(false);
  expect(
    isPartnerOnlyPlan({
      ...ready,
      publicationPost: {
        ...ready.publicationPost,
        publisherPlacements: undefined,
      },
    } as never),
  ).toBe(false);
  expect(
    isPartnerOnlyPlan({
      ...ready,
      targets: [{ ...target, inviteLinkId: 'other' }],
    } as never),
  ).toBe(false);
  expect(
    isPartnerOnlyPlan({
      ...ready,
      publicationPost: {
        ...ready.publicationPost,
        partnerPublications: [
          ready.publicationPost.partnerPublications[0],
          {
            ...ready.publicationPost.partnerPublications[0],
            post: { text: '' },
          },
        ],
      },
    } as never),
  ).toBe(false);
});

it('accepts custom partner content with a link', () => {
  const ready = dto();
  const customTarget = { ...target, promoId: null };
  expect(
    isDebtOnlySchedule({
      ...ready,
      targets: [customTarget],
      publicationPost: {
        ...ready.publicationPost,
        partnerPostSource: 'CUSTOM',
        partnerPublications: [
          {
            ...ready.publicationPost.partnerPublications[0],
            target: customTarget,
          },
        ],
      },
    } as never),
  ).toBe(true);
});
