import { matchRecoveredPost, unlinkedSlots } from './vp-placement-recovery';

const slot = (publicationId: string, instant: number) => ({
  publicationId,
  telegramChannelId: 'c1',
  instant,
  text: 'Ad',
});

describe('vp placement recovery', () => {
  it('leaves only the slots no linked post accounts for', () => {
    const slots = [slot('p1', 1_000_000), slot('p1', 90_000_000)];
    expect(
      unlinkedSlots(slots, [
        { telegramChannelId: 'c1', publicationId: 'p1', at: 90_000_000 },
      ]),
    ).toEqual([slots[0]]);
    expect(
      unlinkedSlots(slots, [{ telegramChannelId: 'c1', at: null }]),
    ).toEqual([slots[1]]);
    expect(unlinkedSlots(slots, [])).toEqual(slots);
  });

  it('matches the nearest uncounted post and skips the counted one', () => {
    const near = {
      telegramChannelId: 'c1',
      telegramMessageId: '1',
      text: 'Ad',
      postDate: new Date(1_000_100),
    };
    const far = {
      telegramChannelId: 'c1',
      telegramMessageId: '2',
      text: 'Ad',
      postDate: new Date(1_000_000 + 3_600_000),
    };
    expect(
      matchRecoveredPost(slot('p1', 1_000_000), [far, near], new Set()),
    ).toBe(near);
    expect(
      matchRecoveredPost(slot('p1', 1_000_000), [far, near], new Set(['1'])),
    ).toBe(far);
    expect(
      matchRecoveredPost(slot('p1', 1_000_000), [near], new Set(['c1:1'])),
    ).toBeUndefined();
  });
});
