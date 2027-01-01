import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Promo } from "@/lib/api";
import { PromosSection } from "./ads-workspace-promos";

vi.mock("@/components/features/telegram/telegram/telegram-post-preview", () => ({
  TelegramPostPreview: () => <div>Promo preview</div>,
}));

const promo = { id: "1", title: "Example", text: "Text" } as Promo;
const handlers = { onEdit: vi.fn(), onDelete: vi.fn(), onToggleArchive: vi.fn(), onToggleClient: vi.fn() };

it("keeps the promo visible without write actions for an investor", () => {
  render(<PromosSection promos={[promo]} loading={false} error={null} access={{ isOwner: false, permissionKeys: ["advertising.view"] }} {...handlers} />);
  expect(screen.getByText("Promo preview")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Actions for Example" })).not.toBeInTheDocument();
});

it("shows only the actions permitted to an editor", () => {
  render(<PromosSection promos={[promo]} loading={false} error={null} access={{ isOwner: false, permissionKeys: ["advertising.editAny"] }} {...handlers} />);
  fireEvent.click(screen.getByRole("button", { name: "Actions for Example" }));
  expect(screen.getByRole("menuitem", { name: "Edit" })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: "Archive" })).toBeInTheDocument();
  expect(screen.queryByRole("menuitem", { name: "Delete" })).not.toBeInTheDocument();
  expect(screen.queryByRole("menuitem", { name: "Send to bot" })).not.toBeInTheDocument();
});

it("shows a loader on the promo and blocks its actions while the delete request is in flight", () => {
  render(<PromosSection promos={[promo]} loading={false} error={null} access={{ isOwner: true, permissionKeys: [] }} {...handlers} deletingIds={new Set(["1"])} />);
  expect(screen.getByRole("status", { name: "Deleting…" })).toBeInTheDocument();
  expect(screen.getByText("Promo preview")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Actions for Example" })).not.toBeInTheDocument();
});

it("keeps the promo's actions available when nothing is being deleted", () => {
  render(<PromosSection promos={[promo]} loading={false} error={null} access={{ isOwner: true, permissionKeys: [] }} {...handlers} deletingIds={new Set()} />);
  expect(screen.queryByRole("status", { name: "Deleting…" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Actions for Example" })).toBeInTheDocument();
});
