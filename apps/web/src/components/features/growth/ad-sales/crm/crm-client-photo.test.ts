import { describe, expect, it } from "vitest";
import { crmClientPhotoUrl } from "./crm-client-photo";

const real = "data:image/webp;base64,AAAA";
const address = "https://t.me/i/userpic/320/dima.jpg";

describe("crmClientPhotoUrl", () => {
  it("never lets a public address hide a downloaded photo", () => {
    expect(crmClientPhotoUrl(address, real, "@dima")).toBe(real);
    expect(crmClientPhotoUrl(`${real}peer`, real, "dima")).toBe(`${real}peer`);
  });

  it("falls back to the peer address, then to the username", () => {
    expect(crmClientPhotoUrl("https://cdn/x.jpg", null, "dima")).toBe("https://cdn/x.jpg");
    expect(crmClientPhotoUrl(null, undefined, "@dima")).toBe(address);
    expect(crmClientPhotoUrl(null, null, null)).toBeNull();
  });
});
