import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import navigation from "@/i18n/locales/en/navigation";
import { OperationLinks } from "./operation-links";

vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ t: (key: keyof typeof navigation) => navigation[key] ?? key }),
}));

it("shows only allowed settings shortcuts", () => {
  const access = { canViewAdmin: false, effectiveFeatureIds: ["operations"] };
  const view = render(<OperationLinks access={{ ...access, effectivePermissionKeys: ["operations.restoreTrash"] }} />);
  expect(screen.getByRole("link", { name: "Scheduled tasks" })).toHaveAttribute("href", "/scheduled-tasks");
  expect(screen.getByRole("link", { name: "Trash" })).toHaveAttribute("href", "/trash");
  view.rerender(<OperationLinks access={{ ...access, effectivePermissionKeys: [] }} />);
  expect(screen.queryByRole("link", { name: "Trash" })).toBeNull();
  expect(screen.getAllByRole("link")).toHaveLength(1);
  view.rerender(<OperationLinks access={{ ...access, effectiveFeatureIds: [] }} />);
  expect(screen.queryByRole("link")).toBeNull();
});
