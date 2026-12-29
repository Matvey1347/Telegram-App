// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { expect, it } from "vitest";

const root = resolve(__dirname, "../features");
const AVATAR = "A picture of a person or a channel, not the emoji of a name.";
const CLASSIC = "Only for the classic design, next to an IconNameField for the new one.";
const CLASSIC_SCREEN = "Opened only from the classic design.";
const UNUSED = "No screen opens this form.";

/** Files that place the emoji button themselves. A form with an emoji and a name uses IconNameField instead. */
const OWN_PICKER: Record<string, string> = {
  "finance/internal/finance-overview-modals.tsx": CLASSIC,
  "finance/internal/transaction-modal.tsx": "A transaction has no name.",
  "finance/internal/v2/forms.tsx": "A transaction has no name.",
  "growth/ad-campaigns/hypothesis-form-modal.tsx": CLASSIC,
  "growth/ad-campaigns/promo-form-view.tsx": CLASSIC,
  "growth/ad-campaigns/promo-lead-type-create.tsx": CLASSIC,
  "growth/ad-sales/crm/crm-contact-action-modal.tsx": AVATAR,
  "growth/ad-sales/crm/crm-emoji-panel.tsx": "Puts an emoji into a message.",
  "growth/ad-sales/crm/crm-tag-creation.tsx": CLASSIC,
  "telegram/ai-posting/ai-posting-media-preference-editor.tsx": "The emoji of a saved card; its form uses IconNameField.",
  "telegram/telegram/channel-avatar-emoji-control.tsx": AVATAR,
  "telegram/telegram/content-hypotheses-modal.tsx": UNUSED,
  "telegram/telegram/managed-post-group-form-modal.tsx": UNUSED,
  "telegram/telegram/managed-posts-import-workspace.tsx": CLASSIC_SCREEN,
  "telegram/telegram/posts-workspace/telegram-draft-editor.tsx": CLASSIC,
  "telegram/telegram/posts-workspace/telegram-planner-format-controls.tsx": CLASSIC_SCREEN,
  "telegram/telegram/telegram-channels-networks-panel.tsx": CLASSIC,
  "telegram/telegram/telegram-network-card.tsx": "The emoji of a saved card; its form uses IconNameField.",
  "telegram/telegram/telegram-time-posts-control.tsx": UNUSED,
  "telegram/telegram/unified-import-entities-preview.tsx": CLASSIC_SCREEN,
  "workspace/account/account-workspace.tsx": AVATAR,
  "workspace/roles/role-editor.tsx": CLASSIC,
  "workspace/workspace-member-modal.tsx": AVATAR,
  "workspace/workspace-members-section.tsx": AVATAR,
  "workspace/workspace-settings-page.tsx": CLASSIC,
};

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  return entry.isDirectory() ? files(path) : path.endsWith(".tsx") && !path.includes(".test.") ? [path] : [];
});

it("every form with an emoji and a name keeps them in one row", () => {
  const sources = new Map(files(root).map((path) => [relative(root, path), readFileSync(path, "utf8")]));
  const own = [...sources].filter(([, source]) => source.includes("<IconPicker")).map(([path]) => path);
  expect(own.sort()).toEqual(Object.keys(OWN_PICKER).sort());
  for (const [path, reason] of Object.entries(OWN_PICKER))
    if (reason === CLASSIC) expect(sources.get(path), path).toContain("<IconNameField");
});
