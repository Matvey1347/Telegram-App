import { existsSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import classicManifest from "@/app/manifest";
import { APPEARANCE_COOKIE, DESIGN_OVERRIDE_COOKIE } from "@/lib/appearance";
import { NEW_DESIGN_HEADER } from "@/lib/new-design-url";
import { generateMetadata } from "./layout";
import { GET } from "./new.webmanifest/route";

const request = vi.hoisted(() => ({ cookies: new Map<string, string>(), headers: new Headers() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (request.cookies.has(name) ? { value: request.cookies.get(name) } : undefined) }),
  headers: async () => request.headers,
}));
vi.mock("@/providers/app-provider", () => ({ AppProvider: () => null }));

const inPublic = (src: string) => existsSync(path.resolve(__dirname, "../../../public", src.slice(1)));

describe("app icons follow the design", () => {
  beforeEach(() => {
    request.cookies.clear();
    request.headers = new Headers();
  });

  it("classic keeps the blue icons of the root layout", async () => {
    expect(await generateMetadata()).toEqual({});
    request.cookies.set(APPEARANCE_COOKIE, "v2.light");
    request.cookies.set(DESIGN_OVERRIDE_COOKIE, "classic");
    expect(await generateMetadata()).toEqual({});
    expect(classicManifest().icons?.every((icon) => !icon.src.startsWith("/brand/v2/"))).toBe(true);
  });

  it("the new design is green, by the saved choice and by the /new address", async () => {
    request.cookies.set(APPEARANCE_COOKIE, "v2.light");
    const saved = await generateMetadata();
    expect(JSON.stringify(saved.icons)).toContain("/brand/v2/app-icon-180.png");
    expect(saved.manifest).toBeUndefined();

    request.cookies.clear();
    request.headers.set(NEW_DESIGN_HEADER, "1");
    expect(await generateMetadata()).toMatchObject({ manifest: "/new.webmanifest", icons: { shortcut: "/brand/v2/app-icon-192.png" } });
  });

  it("the app installed from /new has existing green icons", async () => {
    const { icons } = (await GET().json()) as { icons: { src: string }[] };
    expect(icons).toHaveLength(4);
    expect(icons.every(({ src }) => src.startsWith("/brand/v2/app-icon-") && inPublic(src))).toBe(true);
  });
});
