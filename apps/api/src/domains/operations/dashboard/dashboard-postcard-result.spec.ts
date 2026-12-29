import { calculatePostcardResult } from './dashboard-postcard-result';

describe('postcard test requests', () => {
  it('counts waiting once per link and sums known start snapshots', () => {
    expect(calculatePostcardResult({ promotions: [
      { published: true, links: [{ id: 'a', pending: 23, beforeStart: 21 }, { id: 'b', pending: 0, beforeStart: 0 }] },
      { published: true, links: [{ id: 'a', pending: 23, beforeStart: 21 }, { id: 'c', pending: 13, beforeStart: 12 }] },
    ] })).toEqual({ waiting: 36, beforeStart: 33, missingPromotions: 0 });
  });

  it('marks future and unobserved promotions missing without treating them as zero', () => {
    expect(calculatePostcardResult({ promotions: [
      { published: true, links: [{ id: 'a', pending: 4, beforeStart: 1 }] },
      { published: true, links: [{ id: 'b', pending: null, beforeStart: null }] },
      { published: false, links: [{ id: 'c', pending: 7, beforeStart: 0 }] },
    ] })).toEqual({ waiting: 4, beforeStart: null, missingPromotions: 2 });
  });

  it('does not invent a total without any observed published link', () => {
    expect(calculatePostcardResult({ promotions: [{ published: false, links: [] }] }))
      .toEqual({ waiting: null, beforeStart: null, missingPromotions: 1 });
  });
});
