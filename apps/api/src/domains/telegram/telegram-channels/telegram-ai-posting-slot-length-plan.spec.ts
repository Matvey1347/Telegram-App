import { readWantedSlotLengths } from './telegram-ai-posting-slot-length-plan';

const configuration = { slotLengthOrder: [['ultra'], ['medium'], ['short'], ['long']] };
const dayOf = ({ scheduledAt }: { scheduledAt: string }) => scheduledAt.slice(0, 10);

it('ranks the last day of the window by the whole day, not by what the window still covers', async () => {
  const slot = (hour: string, state = 'AVAILABLE') => ({
    scheduledAt: `2026-01-05T${hour}:10:00.000Z`, timezone: 'UTC', kind: 'CONTENT', state,
  });
  const occurrences = jest.fn().mockResolvedValue({
    channel: [slot('07', 'PAST'), slot('10'), slot('15'), slot('18')],
  });
  const wanted = await readWantedSlotLengths(
    { occurrencesByChannels: occurrences } as never, 'user', 'channel', configuration,
    new Date('2026-01-05T08:00:00Z'), Date.parse('2026-01-05T13:00:00Z'), dayOf,
  );
  expect(wanted.get('2026-01-05T10:10:00.000Z')).toEqual(['medium']);
  expect(occurrences.mock.calls[0][1].to).toBe('2026-01-07T01:00:00.000Z');
});
