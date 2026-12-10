import { placementSlot } from './cross-promotion-placement-binding';

const slot = (
  publicationId: string,
  telegramChannelId: string,
  scheduledAt: string,
) => ({
  publicationId,
  telegramChannelId,
  scheduledAt,
});
const early = slot('plan-1:1', 'channel-1', '2026-12-10T10:00:00.000Z');
const late = slot('plan-2:1', 'channel-1', '2026-12-10T14:00:00.000Z');
const other = slot('plan-2:1', 'channel-2', '2026-12-10T09:00:00.000Z');
const posted = (iso: string) => new Date(iso);

describe('placementSlot', () => {
  it('keeps a link on the slot it names', () => {
    expect(
      placementSlot(
        [early, late],
        { telegramChannelId: 'channel-1', publicationId: 'plan-2:1' },
        null,
      ),
    ).toBe(late);
  });

  it('binds a link without an id to the only slot of its channel', () => {
    expect(
      placementSlot([early, other], { telegramChannelId: 'channel-1' }, null),
    ).toBe(early);
  });

  it.each([
    ['in the stored order', [early, late]],
    ['in reverse order', [late, early]],
  ])(
    'binds by the post’s own time when its channel has several slots, %s',
    (_, slots) => {
      const link = { telegramChannelId: 'channel-1' };
      expect(
        placementSlot(slots, link, posted('2026-12-10T14:00:20.000Z')),
      ).toBe(late);
      expect(
        placementSlot(slots, link, posted('2026-12-10T10:00:00.000Z')),
      ).toBe(early);
    },
  );

  it('binds a link whose id no slot carries any more by the post’s time only', () => {
    const renamed = { telegramChannelId: 'channel-1', publicationId: '1' };
    expect(
      placementSlot([early, late], renamed, posted('2026-12-10T14:00:00.000Z')),
    ).toBe(late);
    // A single remaining slot is not enough for a named link: it may be gone.
    expect(
      placementSlot([early], renamed, posted('2026-12-10T14:00:00.000Z')),
    ).toBeUndefined();
  });

  it.each([
    ['no post time', null],
    ['a time no slot has', posted('2026-12-10T12:00:00.000Z')],
  ])('leaves an ambiguous link unbound with %s', (_, time) => {
    expect(
      placementSlot([early, late], { telegramChannelId: 'channel-1' }, time),
    ).toBeUndefined();
  });

  it('leaves a link unbound when two slots share the post’s time', () => {
    const twin = { ...late, publicationId: 'plan-3:1' };
    expect(
      placementSlot(
        [late, twin],
        { telegramChannelId: 'channel-1' },
        posted(late.scheduledAt),
      ),
    ).toBeUndefined();
  });

  it('leaves a link unbound when two slots carry the same name', () => {
    expect(
      placementSlot(
        [early, { ...early, scheduledAt: late.scheduledAt }],
        { telegramChannelId: 'channel-1', publicationId: 'plan-1:1' },
        null,
      ),
    ).toBeUndefined();
  });
});
