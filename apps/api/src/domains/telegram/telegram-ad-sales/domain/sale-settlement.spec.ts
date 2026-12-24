import { decimal } from './decimal';
import { settleSale } from './sale-settlement';

const settle = (paid: string, agreed: string, dealKind = 'PLACEMENT') => {
  const { status, outstanding, overpaid } = settleSale({ dealKind, paid: decimal(paid), agreed: decimal(agreed) });
  return [status, outstanding.toString(), overpaid.toString()];
};

describe('settleSale', () => {
  it.each([
    ['0', '200', 'UNPAID', '200', '0'],
    ['200', '200', 'PAID', '0', '0'],
    // The bank kept a hryvnia: nobody asks the buyer for it.
    ['199', '200', 'PAID', '0', '0'],
    ['1136.5', '1150', 'PAID', '0', '0'],
    // A total split between channels and added up again.
    ['1649.9999999999998', '1650', 'PAID', '0', '0'],
    ['1650.0000000000002', '1650', 'PAID', '0', '0'],
    ['210', '200', 'OVERPAID', '0', '10'],
  ])('a placement deal: %s received of %s is %s', (paid, agreed, ...expected) => {
    expect(settle(paid, agreed)).toEqual(expected);
  });

  it.each([
    ['0', '500', 'UNPAID', '500', '0'],
    ['300', '500', 'PARTIALLY_PAID', '200', '0'],
    ['499.9999999999999', '500', 'PAID', '0', '0'],
  ])('a deal paid per request: %s received of %s is %s', (paid, agreed, ...expected) => {
    expect(settle(paid, agreed, 'LEADS')).toEqual(expected);
  });
});
