import { draftLengthId, readSlotLengthOrder, wantedSlotLengths } from './telegram-ai-posting-slot-lengths';
import { assignDraftsToSlots } from './telegram-ai-posting-vote-day-slots';

const slot = (scheduledAt: string) => ({ scheduledAt });
const dayOf = ({ scheduledAt }: { scheduledAt: string }) => scheduledAt.slice(0, 10);
const order = [['ultra'], ['medium'], ['short'], ['long']];
const day = (date: string, hours: string[]) => hours.map((hour) => slot(`${date}T${hour}:10:00Z`));
const stock = (...ids: string[]) => ids.map((lengthId) => ({ id: lengthId, lengthId, vote: false }));

describe('slot length order', () => {
  it('gives each slot of the day its own length, whatever the stock order', () => {
    const slots = day('2026-01-05', ['07', '10', '15', '18']);
    const wanted = wantedSlotLengths(order, slots, dayOf);
    const result = assignDraftsToSlots(stock('long', 'short', 'medium', 'ultra'), slots, dayOf, new Set(),
      (item) => wanted.get(item.scheduledAt));
    expect(result.map(({ draft }) => draft)).toEqual(['ultra', 'medium', 'short', 'long']);
  });

  it('never leaves a slot empty when the wanted length is out of stock', () => {
    const slots = day('2026-01-05', ['07', '10', '15', '18']);
    const wanted = wantedSlotLengths(order, slots, dayOf);
    const result = assignDraftsToSlots(stock('long', 'short'), slots, dayOf, new Set(),
      (item) => wanted.get(item.scheduledAt));
    expect(result.map(({ draft }) => draft)).toEqual(['long', 'short']);
  });

  it('drops the preference when it would cost a slot its post', () => {
    const slots = [slot('2026-01-05T18:10:00Z'), slot('2026-01-06T07:10:00Z'), slot('2026-01-06T18:10:00Z')];
    const drafts = [
      { id: 'vote-1', lengthId: 'short', vote: true },
      { id: 'vote-2', lengthId: 'short', vote: true },
      { id: 'long', lengthId: 'long', vote: false },
    ];
    const result = assignDraftsToSlots(drafts, slots, dayOf, new Set(), () => ['long']);
    expect(result).toHaveLength(3);
  });

  it('fills exactly the slots and vote days that the queue order alone would, for any stock', () => {
    let seed = 7;
    const random = (limit: number) => (seed = (seed * 48271) % 2147483647) % limit;
    for (let round = 0; round < 2000; round++) {
      const slots = Array.from({ length: 1 + random(6) }, (_, at) => slot(`2026-01-0${1 + random(3)}T1${at}:00:00Z`));
      const drafts = Array.from({ length: random(8) }, (_, at) => ({
        id: `d${at}`, vote: random(2) === 0, lengthId: ['short', 'long'][random(2)],
      }));
      const wanted = slots.map(() => [['short', 'long'][random(2)]]);
      const kinds = (result: { draft: string; slot: { scheduledAt: string } }[]) => result.map(
        (item) => `${item.slot.scheduledAt}:${drafts.find(({ id }) => id === item.draft)!.vote}`);
      const plain = assignDraftsToSlots(drafts, slots, dayOf);
      const preferred = assignDraftsToSlots(drafts, slots, dayOf, new Set(), (item) => wanted[slots.indexOf(item)]);
      expect(kinds(preferred)).toEqual(kinds(plain));
      expect(new Set(preferred.map(({ draft }) => draft)).size).toBe(preferred.length);
    }
  });

  it('aligns a day already under way with the end of the order', () => {
    const wanted = wantedSlotLengths(order, day('2026-01-05', ['15', '18']), dayOf);
    expect([...wanted.values()]).toEqual([['short'], ['long']]);
  });

  it('classifies an old draft by its text without the channel footer', () => {
    const configuration = { lengths: [
      { id: 'ultra', minCharacters: 0, maxCharacters: 9 },
      { id: 'short', minCharacters: 10, maxCharacters: 99 },
    ] };
    expect(draftLengthId(configuration, null, 'Привіт\n\n[Канал](https://t.me/+abc)')).toBe('ultra');
    expect(draftLengthId(configuration, { editorialMetadata: { length: { id: 'short' } } }, 'ні')).toBe('short');
  });

  it('ignores a malformed saved order', () => {
    expect(readSlotLengthOrder({ slotLengthOrder: 'x' })).toEqual([]);
    expect(readSlotLengthOrder({ slotLengthOrder: [['a', 1], null] })).toEqual([['a'], []]);
  });
});
