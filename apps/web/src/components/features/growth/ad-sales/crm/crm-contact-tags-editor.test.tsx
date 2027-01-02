import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { CrmTagSummary } from "@telegram-system/shared";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { ToastProvider } from "@/providers/toast-provider";
import { CrmTagCreationProvider, useCrmTagCreation } from "./crm-tag-creation";
import { CrmContactTagsEditor } from "./crm-contact-tags-editor";

vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: "v2", theme: "light" } }) }));

vi.mock("@/components/icons/icon-picker", () => ({
  IconPicker: ({ onEmojiChange }: { onEmojiChange: (emoji: string) => void }) =>
    <button type="button" onClick={() => onEmojiChange("📌")}>Choose emoji</button>,
}));

const audience: CrmTagSummary = { id: "external", name: "внеш", color: null, systemKey: null, isSystem: false, assignmentMode: "MANUAL" };
const legacy: CrmTagSummary = { ...audience, id: "old", name: "Legacy" };

it("keeps the existing audience choice when editing another tag", async () => {
  const list = vi.spyOn(telegramCrmApi, "listTags").mockResolvedValue([audience, legacy]);
  const save = vi.spyOn(telegramCrmApi, "setContactTags").mockResolvedValue([audience, legacy]);
  render(<QueryClientProvider client={new QueryClient()}>
    <CrmContactTagsEditor inline canEdit contact={{ id: "client", tags: [audience] }} />
  </QueryClientProvider>);
  fireEvent.click(await screen.findByRole("checkbox", { name: "Legacy" }));
  await waitFor(() => expect(save).toHaveBeenCalledWith("client", ["external", "old"], false));
  list.mockRestore();
  save.mockRestore();
});

it("saves a local audience tag immediately and preserves other stored manual tags", async () => {
  const listTags = vi.spyOn(telegramCrmApi, "listTags").mockResolvedValue([audience, legacy]);
  const save = vi.spyOn(telegramCrmApi, "setContactTags").mockResolvedValue([legacy, audience]);
  const client = new QueryClient();
  render(<QueryClientProvider client={client}>
    <CrmContactTagsEditor inline canEdit contact={{ id: "client", tags: [legacy] }} />
  </QueryClientProvider>);
  fireEvent.click(await screen.findByRole("checkbox", { name: "External" }));
  await waitFor(() => expect(save).toHaveBeenCalledWith("client", ["old", "external"], true));
  await waitFor(() => expect(screen.getByRole("checkbox", { name: "External" })).toBeChecked());
  expect(screen.getByRole("checkbox", { name: "Legacy" })).toBeChecked();
  expect(screen.queryByRole("button", { name: /Save tags/i })).not.toBeInTheDocument();
  listTags.mockRestore();
  save.mockRestore();
});

it("creates and assigns a custom tag with its color and icon, then removes it independently", async () => {
  const custom: CrmTagSummary = { ...legacy, id: "follow-up", name: "Follow-up", color: "#38bdf8",
    emojiPresentation: { type: "unicode", value: "📌" } };
  const list = vi.spyOn(telegramCrmApi, "listTags").mockResolvedValue([legacy]);
  const create = vi.spyOn(telegramCrmApi, "createTag").mockResolvedValue(custom);
  const save = vi.spyOn(telegramCrmApi, "setContactTags").mockResolvedValueOnce([legacy, custom]).mockResolvedValueOnce([legacy]);
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><CrmTagCreationProvider><CrmContactTagsEditor inline canEdit contact={{ id: "client", tags: [legacy] }} /></CrmTagCreationProvider></QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Add tag" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Follow-up" } });
  fireEvent.click(screen.getByRole("button", { name: "Choose emoji" }));
  fireEvent.click(screen.getByRole("button", { name: "Create tag" }));
  await waitFor(() => expect(create).toHaveBeenCalledWith({ name: "Follow-up", color: "#38bdf8", emoji: "📌" }));
  const checkbox = await screen.findByRole("checkbox", { name: /Follow-up/ });
  await waitFor(() => expect(checkbox).toBeEnabled());
  expect(checkbox).toBeChecked();
  fireEvent.click(checkbox);
  await waitFor(() => expect(checkbox).not.toBeChecked());
  expect(screen.getByRole("checkbox", { name: "Legacy" })).toBeChecked();
  expect(save).toHaveBeenNthCalledWith(1, "client", ["old", "follow-up"], false);
  expect(save).toHaveBeenNthCalledWith(2, "client", ["old"], false);
  list.mockRestore();
  create.mockRestore();
  save.mockRestore();
});

it("edits an audience tag from a wider selector without selecting it", async () => {
  const { CustomSelect } = await import("@/components/ui/custom-select");
  const { floatingMenuStyle } = await import("@/components/ui/select-shared");
  const renamed = { ...audience, name: "External media buying partners", color: "#22c55e" };
  const update = vi.spyOn(telegramCrmApi, "updateTag").mockResolvedValue(renamed);
  const select = vi.fn();
  function Filter() {
    const open = useCrmTagCreation();
    return <CustomSelect ariaLabel="CRM tags" value="" onChange={select} fitMenuContent
      onEditOption={() => open?.({ edit: audience })}
      options={[{ value: audience.id, label: "External media buying partners", editLabel: "Edit external tag" }]} />;
  }

  const client = new QueryClient();
  render(<QueryClientProvider client={client}><CrmTagCreationProvider><Filter /></CrmTagCreationProvider></QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "CRM tags" }));
  expect(screen.getByText("External media buying partners")).toHaveClass("[overflow-wrap:anywhere]");
  fireEvent.click(screen.getByRole("button", { name: "Edit external tag" }));
  expect(select).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Name")).toHaveValue("External");
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: renamed.name } });
  fireEvent.click(screen.getByRole("button", { name: "Green" }));
  fireEvent.click(screen.getByRole("button", { name: "Save tag" }));
  await waitFor(() => expect(update).toHaveBeenCalledWith(audience.id, { name: renamed.name, color: "#22c55e", emoji: null }));
  expect(floatingMenuStyle(new DOMRect(40, 40, 100, 40), { minMenuWidth: 250, maxMenuHeight: 320 }))
    .toMatchObject({ left: 40, width: 250 });
  expect(floatingMenuStyle(new DOMRect(window.innerWidth - 120, 40, 100, 40), { minMenuWidth: 250, maxMenuHeight: 320 }))
    .toMatchObject({ left: window.innerWidth - 258, width: 250 });
  update.mockRestore();
});

it("shows a red delete action and deletes a tag in one click without a confirmation", async () => {
  const { CustomSelect } = await import("@/components/ui/custom-select");
  const remove = vi.spyOn(telegramCrmApi, "deleteTag").mockResolvedValue(undefined);
  const onDeleted = vi.fn();
  const select = vi.fn();
  function Filter() {
    const manage = useCrmTagCreation();
    return <CustomSelect value="" onChange={select} ariaLabel="Tag filter"
      options={[{ label: "External", value: audience.id, editLabel: "Edit external", deleteLabel: "Delete external" }]}
      onEditOption={() => manage?.({ edit: audience })} onDeleteOption={() => manage?.({ remove: audience, onDeleted })} />;
  }

  render(<QueryClientProvider client={new QueryClient()}><ToastProvider><CrmTagCreationProvider><Filter /></CrmTagCreationProvider></ToastProvider></QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Tag filter" }));
  expect(screen.getByRole("button", { name: "Edit external" })).toHaveClass("bg-blue-600");
  const button = screen.getByRole("button", { name: "Delete external" });
  expect(button).toHaveClass("bg-red-600");
  fireEvent.click(button);
  expect(select).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(remove).toHaveBeenCalledWith(audience.id));
  await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
  remove.mockRestore();
});

it("a finishing tag delete does not close a tag form opened meanwhile", async () => {
  const { CustomSelect } = await import("@/components/ui/custom-select");
  let finish!: () => void;
  const remove = vi.spyOn(telegramCrmApi, "deleteTag").mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
  function Filter() {
    const manage = useCrmTagCreation();
    return <CustomSelect value="" onChange={vi.fn()} ariaLabel="Tag filter"
      options={[{ label: "External", value: audience.id, editLabel: "Edit external", deleteLabel: "Delete external" }]}
      onEditOption={() => manage?.({ edit: audience })} onDeleteOption={() => manage?.({ remove: audience })} />;
  }
  render(<QueryClientProvider client={new QueryClient()}><ToastProvider><CrmTagCreationProvider><Filter /></CrmTagCreationProvider></ToastProvider></QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Tag filter" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete external" }));
  await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole("button", { name: "Tag filter" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit external" }));
  expect(await screen.findByRole("dialog")).toBeInTheDocument();
  finish();
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  remove.mockRestore();
});

it("mirrors a tag change into the inbox list at once and restores it when saving fails", async () => {
  const { findInboxConversation } = await import("@/lib/features/growth/crm-inbox-cache");
  const { telegramCrmKeys } = await import("@/lib/features/growth/telegram-crm-query");
  vi.spyOn(telegramCrmApi, "listTags").mockResolvedValue([audience]);
  let fail!: (error: Error) => void;
  vi.spyOn(telegramCrmApi, "setContactTags").mockReturnValue(new Promise((_, reject) => { fail = reject; }));
  const client = new QueryClient();
  client.setQueryData(telegramCrmKeys.inboxConversationsList({ filter: "ALL" }), { pageParams: [null], pages: [{ hasMore: false, nextCursor: null, items: [{
    id: "dialog", state: "ACTIVE", tags: [], contact: null, peer: {}, account: {}, unreadCount: 0 }] }] });
  render(<QueryClientProvider client={client}>
    <CrmContactTagsEditor inline canEdit contact={{ id: "client", tags: [] }} inboxConversationId="dialog" />
  </QueryClientProvider>);
  fireEvent.click(await screen.findByRole("checkbox", { name: "External" }));
  await waitFor(() => expect(findInboxConversation(client, "dialog")?.tags?.map(({ id }) => id)).toEqual(["external"]));
  fail(new Error("refused"));
  await waitFor(() => expect(findInboxConversation(client, "dialog")?.tags).toEqual([]));
  expect(screen.getByRole("checkbox", { name: "External" })).not.toBeChecked();
});
