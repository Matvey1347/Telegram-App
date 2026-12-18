import {
  matchIncomingPayment,
  parseMonobankWebhook,
  type PaymentCandidate,
} from './monobank-payment-matcher';

const webhook = (item: Record<string, unknown>) => ({
  type: 'StatementItem',
  data: {
    account: 'acc',
    statementItem: {
      id: 'tx1',
      time: 1766000000,
      amount: 150000,
      currencyCode: 980,
      comment: '',
      ...item,
    },
  },
});

const sale = (
  saleId: string,
  outstanding: string,
  extra: Partial<PaymentCandidate> = {},
): PaymentCandidate => ({
  saleId,
  reference: `AD-${saleId}`,
  advertiserName: 'Acme',
  outstanding,
  currency: 'UAH',
  ...extra,
});

describe('parseMonobankWebhook', () => {
  it('turns minor units into a decimal amount and ISO currency', () => {
    expect(parseMonobankWebhook(webhook({}))).toMatchObject({
      externalId: 'tx1',
      amount: '1500',
      currency: 'UAH',
      paidAt: new Date(1766000000 * 1000),
    });
  });

  it('ignores outgoing payments and foreign payloads', () => {
    expect(parseMonobankWebhook(webhook({ amount: -500 }))).toBeNull();
    expect(parseMonobankWebhook({ type: 'Other' })).toBeNull();
    expect(parseMonobankWebhook(null)).toBeNull();
  });
});

describe('matchIncomingPayment', () => {
  const pay = (comment = '', amount = '1500', currency = 'UAH') => ({
    externalId: 'tx1',
    amount,
    currency,
    comment,
    paidAt: new Date(),
  });

  it('matches by sale reference in the comment', () => {
    const out = matchIncomingPayment(pay('оплата AD-s2'), [
      sale('s1', '1500'),
      sale('s2', '3000'),
    ]);
    expect(out).toEqual({ kind: 'MATCHED', saleId: 's2', by: 'REFERENCE' });
  });

  it('does not match a reference that is only a prefix of another', () => {
    const out = matchIncomingPayment(pay('AD-s10'), [
      sale('s1', '900'),
      sale('s10', '3000'),
    ]);
    expect(out).toEqual({ kind: 'MATCHED', saleId: 's10', by: 'REFERENCE' });
  });

  it('matches by a unique exact outstanding amount in the same currency', () => {
    const out = matchIncomingPayment(pay(), [
      sale('s1', '1500'),
      sale('s2', '900'),
      sale('s3', '1500', { currency: 'USD' }),
    ]);
    expect(out).toEqual({ kind: 'MATCHED', saleId: 's1', by: 'AMOUNT' });
  });

  it('refuses to guess when several sales fit', () => {
    const out = matchIncomingPayment(pay(), [
      sale('s1', '1500'),
      sale('s2', '1500'),
    ]);
    expect(out).toEqual({ kind: 'AMBIGUOUS', saleIds: ['s1', 's2'] });
  });

  it('reports no match when nothing fits', () => {
    expect(matchIncomingPayment(pay(), [sale('s1', '700')])).toEqual({
      kind: 'UNMATCHED',
    });
  });

  it('calls the owner for crypto and BLIK instead of matching', () => {
    for (const comment of ['USDT transfer', 'BLIK 123456', 'крипта']) {
      expect(matchIncomingPayment(pay(comment), [sale('s1', '1500')])).toEqual({
        kind: 'CALL_OWNER',
        reason: 'Crypto or BLIK payment is confirmed by the owner',
      });
    }
  });
});
