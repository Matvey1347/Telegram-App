import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(__dirname, "..", path), "utf8");
const css = read("app/(internal)/nexeloq-v2/charts.css").replace(/\/\*[\s\S]*?\*\//g, "");

const chartFiles = [
  "operations/ai/ai-spending-breakdown.tsx",
  "operations/dashboard/dashboard-insights.tsx",
  "operations/dashboard/dashboard-sales-destination-chart.tsx",
  "growth/ad-campaigns/campaign-admission-view-analytics-modal.tsx",
  "growth/ad-campaigns/campaign-performance-sparkline.tsx",
  "growth/ad-campaigns/mutual-promotion/mutual-promotion-attribution-chart.tsx",
  "growth/ad-sales/ad-campaign-tracking-page.tsx",
  "growth/ad-sales/ad-sales-analytics-panel.tsx",
  "growth/ad-sales/crm/crm-analytics.tsx",
  "growth/ad-sales/crm/crm-navigation.module.css",
  "telegram/telegram/channel-card-actions.tsx",
  "telegram/telegram/channel-performance-history-chart.tsx",
  "telegram/telegram/channel-traffic-attribution-modal.tsx",
  "telegram/telegram/invite-link-history-panel.tsx",
  "telegram/telegram/telegram-channel-graph-charts.tsx",
  "telegram/telegram/telegram-channel-graphs.tsx",
].map((file) => [file, read(`components/features/${file}`)] as const);

/** Page chrome colours that are not part of a chart. */
const allowed = /<PageTabHead[^\n]*\/>|color="#0f766e"|(?:bg|shadow)-\[[^\]]*\]/g;
const themed = /var\(--nx-chart-shade, 100%\)|var\(--nx-(?:chart-[a-z-]+|chrome(?:-line)?), (?:#[0-9a-fA-F]{3,8}|rgba?\([^()]*\))\)/g;

function contrastOnWhite(hex: string) {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

describe("chart colours in the new design", () => {
  it.each(chartFiles)("%s keeps every literal colour behind a token", (_file, source) => {
    const rest = source.replace(themed, "").replace(allowed, "");
    expect(rest.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g)).toBeNull();
  });

  it("defines every used token and only for the new design", () => {
    const used = new Set(chartFiles.flatMap(([, source]) => source.match(/--nx-chart-[a-z-]*[a-z](?![a-z$-])/g) ?? []));
    for (const token of used) expect(css).toContain(`${token}:`);
    for (const [, selector] of css.matchAll(/([^{}]+)\{[^{}]*\}/g)) {
      expect(selector.trim()).toMatch(/^html\[data-design="v2"\]/);
    }
  });

  it("darkens Telegram's own series colours on light and keeps legend text white", () => {
    const light = css.slice(css.indexOf('[data-theme="light"]'));
    expect(light).toMatch(/--nx-chart-shade: 65%;/);
    expect(light).toContain('.text-white[style*="--nx-chart"]');
  });

  it("keeps light series visible on white cards", () => {
    const light = css.slice(css.indexOf('[data-theme="light"]'));
    const series = [...light.matchAll(/--nx-chart-[a-z]+:\s*(#[0-9a-f]{6})/g)];
    expect(series.length).toBeGreaterThan(8);
    for (const [, hex] of series) expect(contrastOnWhite(hex)).toBeGreaterThanOrEqual(3);
  });

  it("keeps campaign rows and performance cards light behind the uplift chart", () => {
    const theme = read("app/(internal)/nexeloq-v2.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const table = read("components/features/growth/ad-campaigns/campaigns-table.tsx");
    const performance = read("components/features/growth/ad-campaigns/campaign-performance-card.tsx");
    const presentation = read("components/features/growth/ad-campaigns/campaign-list-presentation.tsx");
    expect(table).toContain("campaign-table-row");
    expect(performance).toContain("campaign-performance-card");
    expect(presentation).toContain('"bg-neutral-950" : "bg-neutral-900"');
    expect(theme).toMatch(/html\[data-design="v2"\]\[data-theme="light"\] \.campaign-table-row:hover\s*\{\s*background-color:\s*var\(--color-neutral-800\)/);
    expect(theme).toMatch(/html\[data-design="v2"\]\[data-theme="light"\] \.campaign-performance-card[^{}]*\{\s*background-color:\s*var\(--color-neutral-900\)/);
  });
});
