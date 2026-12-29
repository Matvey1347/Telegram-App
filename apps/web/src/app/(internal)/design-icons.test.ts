import { existsSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import appManifest from "@/app/manifest";
import { APPEARANCE_COOKIE, DESIGN_OVERRIDE_COOKIE } from "@/lib/appearance";
import { NEW_DESIGN_HEADER } from "@/lib/new-design-url";
import { generateMetadata, generateViewport } from "./layout";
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
    request.cookies.set(APPEARANCE_COOKIE, "classic.light");
    expect(await generateMetadata()).toEqual({});
    expect(await generateViewport()).toEqual({});
    request.cookies.set(APPEARANCE_COOKIE, "v2.light");
    request.cookies.set(DESIGN_OVERRIDE_COOKIE, "classic");
    expect(await generateMetadata()).toEqual({});
  });

  it("the new design is green by default and on /new, which only there installs its own app", async () => {
    const green = { icons: { shortcut: "/brand/v2/app-icon-192.png", apple: [{ url: "/brand/v2/app-icon-white-180.png" }] } };
    expect(await generateMetadata()).toMatchObject(green);
    // The plain app follows the choice in the profile, so the old design can be chosen in it.
    expect(await generateMetadata()).not.toHaveProperty("manifest");

    request.headers.set(NEW_DESIGN_HEADER, "1");
    expect(await generateMetadata()).toMatchObject({ ...green, manifest: "/new.webmanifest" });
  });

  it("colours the browser bar of the first frame by the theme", async () => {
    expect(await generateViewport()).toEqual({ themeColor: "#ffffff" });
    request.cookies.set(APPEARANCE_COOKIE, "v2.dark");
    expect(await generateViewport()).toEqual({ themeColor: "#0f1412" });
    request.cookies.set(APPEARANCE_COOKIE, "v2.system");
    expect(await generateViewport()).toEqual({ themeColor: [
      { media: "(prefers-color-scheme: light)", color: "#ffffff" }, { media: "(prefers-color-scheme: dark)", color: "#0f1412" },
    ] });
  });

  it.each([["the site", () => appManifest()], ["/new", () => GET().json()]])("the app installed from %s has existing green icons", async (_from, read) => {
    const { icons } = (await read()) as { icons: { src: string }[] };
    expect(icons).toHaveLength(4);
    expect(icons.every(({ src }) => src.startsWith("/brand/v2/app-icon-") && inPublic(src))).toBe(true);
  });
});
