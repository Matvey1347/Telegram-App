import { calculatePostcardResult } from './dashboard-postcard-result';

describe('postcard experiment result', () => {
  it('counts each link once and reports a provisional gain', () => {
    expect(calculatePostcardResult({
      links: [{ id: 'a', requests: 9 }, { id: 'a', requests: 9 }, { id: 'b', requests: 4 }],
      departures: 10,
      complete: true,
    })).toMatchObject({ requests: 13, difference: 3, preliminary: true, admitted: null });
  });

  it('reports a provisional loss for an incomplete period', () => {
    expect(calculatePostcardResult({
      links: [{ id: 'a', requests: 91 }], departures: 125, complete: false,
    })).toMatchObject({ requests: 91, departures: 125, difference: -34, complete: false, preliminary: true, admitted: null });
  });

  it('does not turn a missing counter into zero', () => {
    expect(calculatePostcardResult({
      links: [{ id: 'a', requests: null }], departures: 12, complete: false,
    })).toMatchObject({ requests: null, difference: null, admitted: null });
  });

  it('marks a result incomplete when any contributing counter was not observed', () => {
    expect(calculatePostcardResult({
      links: [{ id: 'a', requests: 2 }, { id: 'b', requests: null }],
      departures: 1,
      complete: true,
    })).toMatchObject({ requests: null, difference: null, complete: false });
  });
});
