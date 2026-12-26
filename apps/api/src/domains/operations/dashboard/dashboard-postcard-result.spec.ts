import { calculatePostcardResult } from './dashboard-postcard-result';

describe('postcard experiment result', () => {
  it('counts each link once and reports a provisional gain', () => {
    expect(calculatePostcardResult({
      links: [{ id: 'a', pending: 9 }, { id: 'a', pending: 9 }, { id: 'b', pending: 4 }],
      departures: 10,
      complete: true,
    })).toMatchObject({ pending: 13, difference: 3, preliminary: true, admitted: null });
  });

  it('reports a provisional loss for an incomplete period', () => {
    expect(calculatePostcardResult({
      links: [{ id: 'a', pending: 91 }], departures: 125, complete: false,
    })).toMatchObject({ pending: 91, departures: 125, difference: null, complete: false, preliminary: true, admitted: null });
  });

  it('does not turn a missing counter into zero', () => {
    expect(calculatePostcardResult({
      links: [{ id: 'a', pending: null }], departures: 12, complete: false,
    })).toMatchObject({ pending: null, difference: null, admitted: null });
  });

  it('marks a result incomplete when any contributing counter was not observed', () => {
    expect(calculatePostcardResult({
      links: [{ id: 'a', pending: 2 }, { id: 'b', pending: null }],
      departures: 1,
      complete: true,
    })).toMatchObject({ pending: 2, knownLinks: 1, totalLinks: 2, difference: null, complete: false });
  });
});
