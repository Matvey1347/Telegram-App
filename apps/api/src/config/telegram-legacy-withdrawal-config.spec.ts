import { telegramLegacyWithdrawalApprovals } from './telegram-legacy-withdrawal-config';

const read = (value?: string) => [
  ...telegramLegacyWithdrawalApprovals({
    TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS: value,
  }),
];
const [first, second, added] = ['a', 'b', 'c'].map((c) => c.repeat(64));

describe('telegramLegacyWithdrawalApprovals', () => {
  it('keeps every existing approval when new digests are appended', () => {
    const existing = `${first},${second}`;
    expect(read(existing)).toEqual([first, second]);
    expect(read(`${existing},${added}`)).toEqual([first, second, added]);
    expect(read(`${existing}, ${added}\n`)).toEqual([first, second, added]);
  });

  it.each([undefined, '', `${first},`, `${first},C${'c'.repeat(63)}`])(
    'admits nothing for an empty or malformed list (%#)',
    (value) => expect(read(value)).toEqual([]),
  );
});
