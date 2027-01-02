import { compareAudienceAssignments } from './telegram-crm-audience-tag';

describe('price offer revisions', () => {
  it('prefers the later revision of the same price message', () => {
    const price = {
      assignedByUserId: null,
      audienceSource: 'PRICE_OFFER',
      audiencePriceAt: new Date('2025-01-01'),
      audiencePriceMessageId: 'message',
    };
    expect(
      compareAudienceAssignments(
        { ...price, audiencePriceEditedAt: new Date('2025-01-03') },
        { ...price, audiencePriceEditedAt: new Date('2025-01-02') },
      ),
    ).toBeGreaterThan(0);
  });
});
