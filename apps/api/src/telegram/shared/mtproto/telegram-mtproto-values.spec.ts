import {
  errorSummary,
  getTelegramErrorCode,
  telegramLongToString,
  toFiniteNumber,
  toJsonSafe,
  toTelegramDate,
} from './telegram-mtproto-values';

describe('telegram-mtproto-values', () => {
  it('toFiniteNumber unwraps long-like values', () => {
    expect(toFiniteNumber('12')).toBe(12);
    expect(toFiniteNumber(5n)).toBe(5);
    expect(toFiniteNumber({ value: '7' })).toBe(7);
    expect(toFiniteNumber('x')).toBeNull();
    expect(toFiniteNumber(null)).toBeNull();
  });

  it('toTelegramDate treats small numbers as unix seconds', () => {
    expect(toTelegramDate(1_700_000_000)?.getTime()).toBe(1_700_000_000_000);
    expect(toTelegramDate(1_700_000_000_000)?.getTime()).toBe(
      1_700_000_000_000,
    );
    expect(toTelegramDate('nope')).toBeNull();
  });

  it('telegramLongToString renders bigint and rejects blanks', () => {
    expect(telegramLongToString(99n)).toBe('99');
    expect(telegramLongToString('  ')).toBeNull();
    expect(telegramLongToString(undefined)).toBeNull();
  });

  it('errorSummary and getTelegramErrorCode read error fields', () => {
    expect(errorSummary('boom')).toEqual({ message: 'boom' });
    expect(errorSummary({ errorMessage: 'FLOOD', seconds: '3' })).toMatchObject(
      {
        errorMessage: 'FLOOD',
        seconds: 3,
      },
    );
    expect(getTelegramErrorCode({ errorMessage: 'FLOOD_WAIT' })).toBe(
      'FLOOD_WAIT',
    );
    expect(getTelegramErrorCode(null)).toBe('UNKNOWN_ERROR');
  });

  it('toJsonSafe converts bigint, buffers and drops functions', () => {
    expect(
      toJsonSafe({ a: 1n, b: Buffer.from('a'), c: () => 1, d: [NaN] }),
    ).toEqual({
      a: '1',
      b: 'YQ==',
      d: [null],
    });
  });
});
