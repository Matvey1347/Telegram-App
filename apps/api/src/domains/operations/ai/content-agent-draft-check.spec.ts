import {
  checkContentDraft,
  CAPTION_LIMIT,
  TEXT_LIMIT,
} from './content-agent-draft-check';

const insights = { sampleSize: 40, bestHoursUtc: [9, 20], mediaLift: 1.8 };

describe('checkContentDraft', () => {
  it('passes a normal draft scheduled at a best hour', () => {
    const r = checkContentDraft(
      {
        text: 'Hello',
        hasMedia: true,
        scheduledAt: new Date(Date.UTC(2026, 11, 20, 9, 30)),
      },
      insights,
    );
    expect(r).toEqual({ ok: true, issues: [] });
  });

  it('rejects empty text', () => {
    const r = checkContentDraft({ text: '   ', hasMedia: false }, insights);
    expect(r.ok).toBe(false);
    expect(r.issues.map((i) => i.code)).toContain('EMPTY_TEXT');
  });

  it('uses the shorter caption limit when media is attached', () => {
    const text = 'a'.repeat(CAPTION_LIMIT + 1);
    expect(
      checkContentDraft({ text, hasMedia: true }, insights).issues.map(
        (i) => i.code,
      ),
    ).toContain('TOO_LONG');
    expect(checkContentDraft({ text, hasMedia: false }, insights).ok).toBe(
      true,
    );
    expect(
      checkContentDraft(
        { text: 'a'.repeat(TEXT_LIMIT + 1), hasMedia: false },
        insights,
      ).ok,
    ).toBe(false);
  });

  it('only warns about hour and media, which are advice and not errors', () => {
    const r = checkContentDraft(
      {
        text: 'Hi',
        hasMedia: false,
        scheduledAt: new Date(Date.UTC(2026, 11, 20, 3)),
      },
      insights,
    );
    expect(r.ok).toBe(true);
    expect(r.issues.map((i) => i.code).sort()).toEqual([
      'MEDIA_RECOMMENDED',
      'OFF_BEST_HOUR',
    ]);
  });

  it('gives no hour or media advice without insights', () => {
    const r = checkContentDraft(
      {
        text: 'Hi',
        hasMedia: false,
        scheduledAt: new Date(Date.UTC(2026, 11, 20, 3)),
      },
      null,
    );
    expect(r).toEqual({ ok: true, issues: [] });
  });

  it('allows media without a caption and counts emoji as one character', () => {
    expect(checkContentDraft({ text: '', hasMedia: true }, insights).ok).toBe(
      true,
    );
    const emoji = '😀'.repeat(CAPTION_LIMIT);
    expect(
      checkContentDraft({ text: emoji, hasMedia: true }, insights).ok,
    ).toBe(true);
  });
});
