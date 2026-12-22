import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';

describe('managed post identity normalization', () => {
  const service = new TelegramManagedPostIdentityService();

  it('keeps the album primary id semantics', () => {
    expect(service.primaryMessageId(['40', '41', '42'], 2)).toBe('41');
    expect(service.primaryMessageId(['42'], 0)).toBe('42');
    expect(service.primaryMessageId([], 3)).toBeNull();
    expect(service.primaryMessageId(['40', '41'], 5)).toBe('41');
  });

  it('normalizes empty text and visible link text for identity matching', () => {
    expect(service.normalizedPlainText('')).toBe('');
    expect(
      service.normalizedPlainText('  [Read Guide](https://example.com)  '),
    ).toBe('read guide');
    expect(service.normalizedPlainText('[Open](tg-post:post_123)')).toBe(
      'open',
    );
  });
});
