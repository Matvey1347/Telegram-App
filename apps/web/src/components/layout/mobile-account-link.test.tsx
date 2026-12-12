import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { MobileAccountLink } from "./mobile-account-link";

vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

it("links the mobile header avatar to the account page and is hidden on desktop", () => {
  render(<MobileAccountLink />);
  const link = screen.getByRole("link", { name: "navigation.myProfile" });
  expect(link).toHaveAttribute("href", "/account");
  expect(link.className).toContain("lg:hidden");
});
