import { act, fireEvent, render, screen } from "@testing-library/react";
import { Suspense, lazy } from "react";
import { expect, it, vi } from "vitest";

const pending = vi.hoisted(() => {
  let resolve!: (value: { default: () => React.ReactNode }) => void;
  const promise = new Promise<{ default: () => React.ReactNode }>((done) => { resolve = done; });
  return { promise, resolve };
});

vi.mock("next/dynamic", () => ({ default: () => lazy(() => pending.promise) }));
vi.mock("@/components/features/telegram/telegram/use-telegram-channels-workspace-reads", () => ({
  useTelegramChannelsWorkspaceReads: () => ({ channels: [], networks: [] }),
}));

import { CrmSavedMessages } from "./crm-saved-messages";

it("keeps the inbox visible while the saved messages window loads", async () => {
  render(<Suspense fallback={null}><main><CrmSavedMessages /></main></Suspense>);
  const button = screen.getByRole("button", { name: "Сохранённые сообщения" });
  fireEvent.click(button);
  expect(button).toBeVisible();
  expect(screen.getByRole("button", { name: "Сохранённые сообщения" })).toBe(button);
  await act(async () => { pending.resolve({ default: () => <div role="dialog">Saved messages</div> }); await pending.promise; });
  expect(screen.getByRole("button", { name: "Сохранённые сообщения" })).toBe(button);
  expect(screen.getByRole("dialog")).toBeVisible();
});
