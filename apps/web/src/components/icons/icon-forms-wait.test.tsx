import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { InternalTransactionModal } from "@/components/features/finance/internal/transaction-modal";
import { RecordTransaction } from "@/components/features/finance/internal/v2/forms";
import { AiPostingMediaPreferenceEditor } from "@/components/features/telegram/ai-posting/ai-posting-media-preference-editor";
import { AiPostingTaxonomyEditor } from "@/components/features/telegram/ai-posting/ai-posting-taxonomy-editor";
import { ChannelPresentationSettingsModal } from "@/components/features/telegram/telegram/channel-presentation-settings-modal";
import { ContentHypothesesWorkspace } from "@/components/features/telegram/telegram/content-hypotheses-modal";
import { GroupFormModal } from "@/components/features/telegram/telegram/managed-post-group-form-modal";
import { AddTimePostButton, TimePostsControl } from "@/components/features/telegram/telegram/telegram-time-posts-control";
import { AccountWorkspace } from "@/components/features/workspace/account/account-workspace";
import { WorkspaceMemberModal } from "@/components/features/workspace/workspace-member-modal";
import { accountApi, telegramChannelsApi, telegramContentHypothesesApi } from "@/lib/api";
import { ToastProvider } from "@/providers/toast-provider";
import { renderWithI18n } from "@/test/render-with-i18n";

vi.mock("./icon-picker", () => ({
  IconPicker: ({ onPendingChange }: { onPendingChange?: (pending: boolean) => void }) => <>
    <button type="button" onClick={() => onPendingChange?.(true)}>choose emoji</button>
    <button type="button" onClick={() => onPendingChange?.(false)}>emoji saved</button>
  </>,
}));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/components/features/workspace/account/appearance-settings", () => ({ AppearanceSettings: () => null }));

const none = () => undefined;
const click = (name: string, index = 0) => fireEvent.click(screen.getAllByRole("button", { name })[index]);
const type = (value: string, index = 0) => fireEvent.change(screen.getAllByRole("textbox")[index], { target: { value } });
const view = (ui: ReactElement) => renderWithI18n(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>{ui}</ToastProvider></QueryClientProvider>,
);
const time = (id: string) => ({ id, title: id, time: "09:00", iconId: null, iconPresentation: null });
const finance = { open: true, title: "Expense", accounts: [], members: [], categories: [], initialType: "expense" as const, onSubmit: none, onClose: none };
const sphere = { id: "s", name: "Cities", emoji: "🏙", tier: "PRIMARY" as const, parentId: null, description: "", sources: [], mediaPreferenceId: null };
const rubric = { id: "r", sphereId: null, name: "News", emoji: "📰", description: "", goal: "", lengthIds: [] };
const taxonomy = <AiPostingTaxonomyEditor spheres={[sphere]} rubrics={[rubric]} lengths={[]} mediaPreferences={[]}
  onSpheres={none} onRubrics={none} onLengths={none} />;

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([]);
  vi.spyOn(telegramContentHypothesesApi, "list").mockResolvedValue([]);
  vi.spyOn(accountApi, "me").mockResolvedValue({ id: "u", name: "Alex", email: "a@example.com", avatarIconId: null, assignedTelegramUserAccounts: [] } as never);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each<[string, string, ReactElement, () => unknown]>([
  ["a member", "Save", <WorkspaceMemberModal key="" open mode="edit" onClose={none} onSubmit={none} currentRole="owner" telegramAccounts={[]}
    accountOwnerById={new Map()} roles={[{ id: "r1", name: "Editor", systemKey: null } as never]} rolesLoading={false} rolesError={false}
    member={{ id: "m", user: { name: "Ann", email: "ann@example.com" }, roleDefinition: { id: "r1" } } as never} />, none],
  ["the profile", "Save changes", <AccountWorkspace key="" />, none],
  ["a post group", "Save group", <GroupFormModal key="" value="new" channelId="c" onClose={none} onSaved={async () => {}} />, () => type("Spring")],
  ["a hypothesis", "Save hypothesis", <ContentHypothesesWorkspace key="" channelId="c" />, () => { click("New hypothesis"); type("Short posts"); }],
  ["the channel's look", "Save", <ChannelPresentationSettingsModal key="" channel={{ id: "c", title: "Business" } as never} onClose={none} />, none],
  ["the post times", "Save times", <TimePostsControl key="" channelId="c" timePosts={[time("Morning")]} />, () => click("Time posts")],
  ["a new post time", "Add time", <AddTimePostButton key="" channelId="c" timePosts={[]} />, () => click("Add new time")],
  ["a media preference", "Add", <AiPostingMediaPreferenceEditor key="" preferences={[]} onChange={none} />, () => { click("Add preference"); type("Drawings"); }],
  ["an area", "Done", taxonomy, () => click("Edit area Cities")],
  ["a rubric", "Done", taxonomy, () => { fireEvent.click(screen.getByRole("tab", { name: "Rubrics" })); click("Edit rubric News"); }],
  ["an operation", "Save", <InternalTransactionModal key="" {...finance} />, none],
  ["an operation in the new design", "Record expense", <RecordTransaction key="" {...finance} />, none],
])("saves %s only after its new emoji", async (_, save, form, open) => {
  view(form);
  await waitFor(() => expect(screen.getAllByRole("button").length).toBeGreaterThan(0));
  open();
  const button = await screen.findByRole("button", { name: save });
  await waitFor(() => expect(button).toBeEnabled());
  click("choose emoji");
  expect(button).toBeDisabled();
  click("emoji saved");
  expect(button).toBeEnabled();
});

it("waits for the emoji of every post time", () => {
  view(<TimePostsControl channelId="c" timePosts={[time("Morning"), time("Evening")]} />);
  click("Time posts");
  click("choose emoji");
  click("choose emoji", 1);
  click("emoji saved");
  expect(screen.getByRole("button", { name: "Save times" })).toBeDisabled();
  click("emoji saved", 1);
  expect(screen.getByRole("button", { name: "Save times" })).toBeEnabled();
});

it("keeps the window of an area open until its emoji is saved", () => {
  view(taxonomy);
  click("Edit area Cities");
  click("choose emoji");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  click("emoji saved");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});
