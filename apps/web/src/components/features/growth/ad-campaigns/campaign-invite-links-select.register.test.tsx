import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CampaignInviteLinksSelect } from "./campaign-invite-links-select";

type Registered = { id: string; name: string; url: string };
const hook = vi.hoisted(() => ({ onRegistered: null as null | ((link: Registered) => void) }));

vi.mock("@/lib/features/telegram/use-telegram-invite-link-options", () => ({
  useTelegramInviteLinkOptions: () => ({ links: [], loading: false, requestAll: vi.fn() }),
}));
vi.mock("@/lib/features/telegram/use-register-telegram-invite-link", () => ({
  useRegisterTelegramInviteLink: (options: { onRegistered: (link: Registered) => void }) => {
    hook.onRegistered = options.onRegistered;
    return {
      mutateAsync: async (url: string) =>
        options.onRegistered({ id: "new", name: "Новая", url: "https://t.me/+Fresh_1" }),
    };
  },
}));

describe("CampaignInviteLinksSelect registration", () => {
  it("does not offer verification again for a link that was just added", async () => {
    function Form() {
      const [value, setValue] = useState<string[]>([]);
      return (
        <CampaignInviteLinksSelect
          channelId="channel" value={value} initialLinks={[]} enabled
          onChange={setValue} windows={{}} onWindowChange={vi.fn()}
        />
      );
    }
    render(<Form />);
    await userEvent.click(screen.getByRole("button", { name: "Select invite links" }));
    await userEvent.type(screen.getByPlaceholderText("Search..."), "t.me/+Fresh_1?utm=1");
    await userEvent.click(screen.getByRole("button", { name: "Verify and add this invite link" }));

    await userEvent.click(screen.getByRole("button", { name: /Новая/ }));
    await userEvent.type(screen.getByPlaceholderText("Search..."), "t.me/+Fresh_1?utm=2");
    expect(screen.queryByRole("button", { name: "Verify and add this invite link" })).not.toBeInTheDocument();
  });
});
