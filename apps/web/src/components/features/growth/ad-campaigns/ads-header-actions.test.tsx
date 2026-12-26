import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Button, PageHeader } from "@/components/ui/primitives";
import { LegacyCreativeLinkRedirect } from "@/components/features/workspace/creatives/legacy-creative-link-redirect";
import { AdsHeaderActions } from "./ads-header-actions";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ locale: "en" }),
  useOptionalI18n: () => null,
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: vi.fn() }),
}));

afterEach(() => {
  vi.restoreAllMocks();
  replace.mockClear();
  window.history.replaceState(null, "", "/");
});

it("keeps the promo create action without the encyclopedia", async () => {
  const create = vi.fn();

  render(<PageHeader title="Promo creatives" action={
    <AdsHeaderActions><Button onClick={create}>Create promo</Button></AdsHeaderActions>
  } />);

  expect(screen.queryByRole("button", { name: "Creative encyclopedia" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Create promo" }));
  expect(create).toHaveBeenCalledOnce();
});

it("forwards older copied links to Promo while preserving the creative and workspace", () => {
  window.history.replaceState(null, "", "/#creative=example&workspace=studio");
  render(<LegacyCreativeLinkRedirect />);
  expect(replace).toHaveBeenCalledWith(
    "/ad-campaigns?section=promo#creative=example&workspace=studio",
  );
});
