import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { APPEARANCE_COOKIE, appearanceFromCookies, appearanceScript, applyAppearance, DESIGN_OVERRIDE_COOKIE, LEGACY_APPEARANCE_COOKIE, parseAppearance } from "./appearance";

const root = document.documentElement;
const css = readFileSync(resolve(__dirname, "../app/(internal)/nexeloq-v2.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function luminance(hex: string) {
  const full = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, "$&$&") : hex;
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = parseInt(full.slice(at, at + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};
/** Literal colours of the rule block whose selector contains `marker`. */
function palette(marker: string) {
  const start = css.indexOf("{", css.indexOf(marker));
  const block = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...block.matchAll(/--color-([a-z]+-?\d*):\s*(#[0-9a-f]{3,6})/g)].map((m) => [m[1], m[2]]));
}

describe("appearance", () => {
  it("sets the native control scheme for each v2 theme", () => {
    expect(css).toMatch(/html\[data-design="v2"\]\[data-theme="dark"\]\s*\{[^}]*color-scheme:\s*dark/);
    expect(css).toMatch(/html\[data-design="v2"\]\[data-theme="light"\]\s*\{[^}]*color-scheme:\s*light/);
  });
  beforeEach(() => {
    root.removeAttribute("data-design");
    root.removeAttribute("data-theme");
  });

  it("turns the text of a grey button white when the pointer darkens it, readable in both themes", () => {
    const rule = css.match(/\[data-theme="light"\] :is\(\.hover\\:bg-neutral-600, \.hover\\:bg-neutral-500\):is\(button, a\):not\(:disabled\):hover \{([^}]*)\}/)![1];
    expect(rule).toContain("color: #fff; --color-white: #fff;");
    expect(contrast("#ffffff", rule.match(/background-color: (#[0-9a-f]{6})/)![1])).toBeGreaterThanOrEqual(4.5);
    // The dark theme keeps its white text on its own hover grey.
    expect(contrast("#ffffff", palette('[data-theme="dark"],')["neutral-600"])).toBeGreaterThanOrEqual(4.5);
  });

  it("shows the new design for missing, broken or unknown cookies", () => {
    for (const value of [undefined, null, "", "v3.dark", "<script>"]) expect(parseAppearance(value)).toMatchObject({ design: "v2" });
    expect(parseAppearance("classic.dark")).toEqual({ design: "classic", theme: "dark" });
    expect(parseAppearance("v2.dark")).toEqual({ design: "v2", theme: "dark" });
    expect(parseAppearance("v2.pink")).toEqual({ design: "v2", theme: "light" });
  });

  it("moves a browser remembered on the old design to the new one with its theme, until it is chosen again", () => {
    const shown = (cookies: Record<string, string>) => appearanceFromCookies((name) => cookies[name]);
    expect(shown({})).toEqual({ design: "v2", theme: "light" });
    expect(shown({ [LEGACY_APPEARANCE_COOKIE]: "classic.dark" })).toEqual({ design: "v2", theme: "dark" });
    expect(shown({ [LEGACY_APPEARANCE_COOKIE]: "v2.system" })).toEqual({ design: "v2", theme: "system" });
    expect(shown({ [LEGACY_APPEARANCE_COOKIE]: "v2.dark", [APPEARANCE_COOKIE]: "classic.light" })).toEqual({ design: "classic", theme: "light" });
    expect(shown({ [APPEARANCE_COOKIE]: "v2.dark", [DESIGN_OVERRIDE_COOKIE]: "classic" })).toEqual({ design: "classic", theme: "dark" });
  });

  it("marks <html> only for the new design and cleans up for the current one", () => {
    applyAppearance({ design: "v2", theme: "dark" });
    expect(root.dataset).toMatchObject({ design: "v2", theme: "dark" });
    applyAppearance({ design: "classic", theme: "dark" });
    expect(root.hasAttribute("data-design")).toBe(false);
    expect(root.hasAttribute("data-theme")).toBe(false);
  });

  it("keeps the light status bar legible on older installed iPhone apps", () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_7 like Mac OS X)", standalone: true });
    applyAppearance({ design: "v2", theme: "light" });
    expect(root.dataset.legacyIosStatusBar).toBe("true");
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (iPad; CPU OS 17_7 like Mac OS X)", standalone: true });
    applyAppearance({ design: "v2", theme: "light" });
    expect(root.dataset.legacyIosStatusBar).toBe("true");
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) Version/27.2 Mobile Safari/604.1", standalone: true });
    new Function(appearanceScript({ design: "v2", theme: "light" }))();
    expect(root.dataset.legacyIosStatusBar).toBeUndefined();
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) Mobile/15E148", standalone: true });
    vi.stubGlobal("CSS", { supports: (property: string, value: string) => property === "position-area" && value === "top" });
    applyAppearance({ design: "v2", theme: "light" });
    expect(root.dataset.legacyIosStatusBar).toBeUndefined();
    vi.stubGlobal("CSS", { supports: () => false });
    applyAppearance({ design: "v2", theme: "light" });
    expect(root.dataset.legacyIosStatusBar).toBe("true");
    applyAppearance({ design: "classic", theme: "light" });
    expect(root.dataset.legacyIosStatusBar).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it("applies the same state before paint, following the system theme", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    expect(appearanceScript({ design: "classic", theme: "system" })).toBe("");
    new Function(appearanceScript({ design: "v2", theme: "system" }))();
    expect(root.dataset).toMatchObject({ design: "v2", theme: "dark" });
    vi.unstubAllGlobals();
  });

  it("scopes every v2 rule, so the current design cannot change", () => {
    const controls = readFileSync(resolve(__dirname, "../app/(internal)/nexeloq-v2/components.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = [...(css + controls).matchAll(/([^{}]+)\{[^{}]*\}/g)].map((match) => match[1].trim());
    expect(selectors.length).toBeGreaterThan(10);
    for (const selector of selectors) {
      if (selector === "@font-face") continue;
      const topLevel = selector.replace(/\((?:[^()]|\([^()]*\))*\)/g, "()").split(",");
      for (const part of topLevel) expect(part.trim()).toMatch(/^html\[data-design="v2"\]/);
    }
  });

  it("keeps text readable on its usual surfaces in both themes", () => {
    const light = palette('html[data-design="v2"][data-theme="light"] {');
    const dark = palette('html[data-design="v2"][data-theme="dark"],');
    for (const [theme, families] of [[light, ["blue", "amber", "rose", "sky", "violet"]], [dark, ["blue"]]] as const) {
      for (const step of ["100", "200", "300", "400", "500"]) {
        for (const surface of ["900", "950"]) expect(contrast(theme[`neutral-${step}`], theme[`neutral-${surface}`])).toBeGreaterThanOrEqual(4.5);
      }
      for (const family of families) {
        expect(contrast(theme[`${family}-300`], theme[`${family}-950`])).toBeGreaterThanOrEqual(4.5);
        expect(contrast("#ffffff", theme[`${family}-600`])).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
