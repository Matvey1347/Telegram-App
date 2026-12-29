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

it('does not drop an old own post or silently accept an unfilled partner target', () => {
  const ready = dto();
  expect(
    isDebtOnlySchedule({
      ...ready,
      publicationPost: { ...ready.publicationPost, text: 'Old own post' },
    } as never),
  ).toBe(false);
  const extra = { telegramChannelId: 'other', promoId: null, inviteLinkId: '' };
  expect(
    isDebtOnlySchedule({ ...ready, targets: [target, extra] } as never),
  ).toBe(false);
  expect(
    isDebtOnlySchedule({ ...ready, targets: [target, null] } as never),
  ).toBe(false);
  expect(
    isDebtOnlySchedule({
      ...ready,
      targets: [target, extra],
      pendingPlacements: [
        ...ready.pendingPlacements,
        { side: 'PARTNER', placements: [], targetChannelId: 'other' },
      ],
    } as never),
  ).toBe(true);
});

it('accepts an unspecified partner time but refuses malformed placements', () => {
  const ready = dto();
  const partner = ready.publicationPost.partnerPublications[0];
  expect(isDebtOnlySchedule(ready as never)).toBe(true);
  expect(
    isDebtOnlySchedule({
      ...ready,
      publicationPost: {
        ...ready.publicationPost,
        partnerPublications: [{ ...partner, placements: undefined }],
      },
    } as never),
  ).toBe(false);
  expect(
    isDebtOnlySchedule({
      ...ready,
      publicationPost: {
        ...ready.publicationPost,
        partnerPublications: [
          { ...partner, placements: [{ scheduledAt: 'bad-date' }] },
        ],
      },
    } as never),
  ).toBe(false);
});

it('rejects invalid partner deletion deadlines while allowing a valid interval', () => {
  const ready = dto();
  const partner = ready.publicationPost.partnerPublications[0];
  const withInterval = (deleteAt: string) => ({
    ...ready,
    publicationPost: {
      ...ready.publicationPost,
      partnerPublications: [
        {
          ...partner,
          placements: [
            {
              telegramChannelId: 'target',
              scheduledAt: '2100-01-01T10:00:00Z',
              deleteAt,
            },
          ],
        },
      ],
    },
  });
  expect(isDebtOnlySchedule(withInterval('bad-date') as never)).toBe(false);
  expect(
    isDebtOnlySchedule(withInterval('2100-01-01T09:00:00Z') as never),
  ).toBe(false);
  expect(
    isDebtOnlySchedule(withInterval('2100-01-02T10:00:00Z') as never),
  ).toBe(true);
});

it('requires each part of the explicit debt and linked partner post', () => {
  const ready = dto();
  const partner = ready.publicationPost.partnerPublications[0];
  const withPartner = (change: object) => ({
    ...ready,
    publicationPost: {
      ...ready.publicationPost,
      partnerPublications: [{ ...partner, ...change }],
    },
  });
  expect(
    isDebtOnlySchedule({
      ...ready,
      pendingPlacements: [
        { side: 'PARTNER', placements: ready.pendingPlacements[0].placements },
      ],
    } as never),
  ).toBe(false);
  expect(
    isDebtOnlySchedule({
      ...ready,
      pendingPlacements: [{ side: 'MINE', placements: [] }],
    } as never),
  ).toBe(false);
  expect(
    isPartnerOnlyPlan({
      ...ready,
      publicationPost: {
        ...ready.publicationPost,
        publisherPublications: undefined,
      },
    } as never),
  ).toBe(false);
  expect(
    isPartnerOnlyPlan({
      ...ready,
      publicationPost: { ...ready.publicationPost, partnerPublications: [] },
    } as never),
  ).toBe(false);
  expect(
    isPartnerOnlyPlan(
      withPartner({ target: { ...target, inviteLinkId: '' } }) as never,
    ),
  ).toBe(false);
  expect(
    isPartnerOnlyPlan(
      withPartner({ target: { ...target, promoId: null } }) as never,
    ),
  ).toBe(false);
  expect(
    isPartnerOnlyPlan(
      withPartner({
        target: { ...target, telegramChannelId: 'other' },
      }) as never,
    ),
  ).toBe(false);
  expect(
    isPartnerOnlyPlan(
      withPartner({ target: { ...target, promoId: 'other' } }) as never,
    ),
  ).toBe(false);
  expect(isPartnerOnlyPlan(withPartner({ post: { text: 42 } }) as never)).toBe(
    false,
  );
});
