import type { ResolvedEmoji } from '@telegram-system/shared';
import { autopilotReportIcon } from './autopilot-report-icons';
import { publicationCheckMessages } from './publication-check-message';
import { coverageNotificationLines } from './publication-notification-message';

const row = (id: string, published: number, planned: number) => ({
  id,
  title: id,
  iconPresentation: null,
  published,
  planned,
});
const same = (a: ResolvedEmoji | null | undefined, b: ResolvedEmoji) =>
  a?.type === 'unicode' &&
  b.type === 'unicode' &&
  a.telegramCustomEmojiId === b.telegramCustomEmojiId;

describe('report glyphs use the Nexeloq set, not plain unicode', () => {
  it('check message: days heading, alert for missed, ok for complete', () => {
    const [message] = publicationCheckMessages('2026-12-16', [
      row('a', 1, 2),
      row('b', 2, 2),
    ]);
    const icons = message.lines.map((line) => line.icon);
    expect(same(icons[0], autopilotReportIcon('days'))).toBe(true);
    const alert = message.lines.findIndex((l) =>
      same(l.icon, autopilotReportIcon('alert')),
    );
    const ok = message.lines.findIndex((l) =>
      same(l.icon, autopilotReportIcon('ok')),
    );
    expect(alert).toBeGreaterThan(0);
    expect(ok).toBeGreaterThan(alert);
    expect(message.lines[alert].text).toContain('Вышло не всё');
    expect(message.lines[ok].text).toContain('Всё вышло');
  });

  it('coverage: error icon at zero days, days icon otherwise', () => {
    expect(
      same(
        coverageNotificationLines(0, [])[0].icon,
        autopilotReportIcon('error'),
      ),
    ).toBe(true);
    expect(
      same(
        coverageNotificationLines(3, [])[0].icon,
        autopilotReportIcon('days'),
      ),
    ).toBe(true);
  });
});
