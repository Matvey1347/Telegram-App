import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { iconsApi } from "@/lib/api";
import { BotAdCampaignDialog } from "./bot-ad-campaign-dialog";

const seed = {};

afterEach(() => { localStorage.clear(); vi.useRealTimers(); vi.restoreAllMocks(); });

it("restores an unfinished campaign from the standard picker", async () => {
  const user = userEvent.setup();
  const onSave = vi.fn().mockResolvedValue(undefined);
  const show = () =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <BotAdCampaignDialog
          seed={seed}
          promos={[{ id: "promo", title: "Promo" }]}
          channels={[
            {
              id: "test",
              title: "Editorial sandbox",
              avatarPresentation: null,
            },
          ]}
          pending={false}
          loading={false}
          failed={false}
          workspaceId="workspace"
          botScope="bot:LOCAL"
          onClose={vi.fn()}
          onSave={onSave}
        />
      </QueryClientProvider>,
    );

  const first = show();
  const name = screen.getByRole("textbox", { name: "Campaign name" });
  await user.type(name, "November campaign");
  const target = screen.getByRole("button", { name: "Publishing channels" });
  await user.click(target);
  const option = await screen.findByRole("button", {
    name: /Editorial sandbox/,
  });
  await user.click(option);
  await user.click(target);
  await user.click(screen.getByRole("button", { name: "Save as draft" }));
  expect(screen.getByText("November campaign")).toBeVisible();
  first.unmount();

  show();
  await user.click(
    screen.getByRole("button", { name: "Continue draft November campaign" }),
  );
  expect(screen.getByRole("textbox", { name: "Campaign name" })).toHaveValue(
    "November campaign",
  );
  expect(
    screen.getByRole("button", { name: "Publishing channels" }),
  ).toHaveTextContent("Editorial sandbox");
  expect(onSave).not.toHaveBeenCalled();
});

it("auto-names the campaign day/month//promo until the user types a name", async () => {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BotAdCampaignDialog
        seed={{ promo: { id: "promo", title: "Promo" } } as never}
        promos={[{ id: "promo", title: "Promo" }]}
        channels={[]}
        pending={false}
        loading={false}
        failed={false}
        workspaceId="workspace"
        botScope="bot:AUTO"
        onClose={vi.fn()}
        onSave={vi.fn()}
      />
    </QueryClientProvider>,
  );
  const name = screen.getByRole("textbox", { name: "Campaign name" });
  const pickDay = async (day: string) => {
    await user.click(screen.getByRole("button", { name: "Select Date" }));
    const popover = screen.getByRole("dialog", { name: "Select start date" });
    await user.click(within(popover).getAllByText(day).find((el) => el.closest("button"))!);
  };
  await pickDay("15");
  expect((name as HTMLInputElement).value).toMatch(/^15\/\d+\/\/Promo$/);
  await user.clear(name);
  await user.type(name, "Mine");
  await pickDay("16");
  expect(name).toHaveValue("Mine");
});

it("does not wait for the emoji of a form that was put aside as a draft", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-10T10:00:00") });
  const createEmoji = vi.spyOn(iconsApi, "createEmoji").mockReturnValue(new Promise(() => {}));
  vi.spyOn(iconsApi, "list").mockResolvedValue([]);
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BotAdCampaignDialog
        seed={{ title: "January", channelId: "test", promo: { id: "promo", title: "Promo" } }}
        promos={[{ id: "promo", title: "Promo" }]}
        channels={[{ id: "test", title: "Editorial sandbox", avatarPresentation: null }]}
        pending={false}
        loading={false}
        failed={false}
        workspaceId="workspace"
        botScope="bot:EMOJI"
        onClose={vi.fn()}
        onSave={vi.fn()}
      />
    </QueryClientProvider>,
  );
  const create = () => screen.getByRole("button", { name: "Create campaign" });
  await user.click(screen.getByRole("button", { name: "Select Date" }));
  await user.click(within(screen.getByRole("dialog", { name: "Select start date" })).getAllByText("15").find((el) => el.closest("button"))!);
  await user.type(screen.getByRole("textbox", { name: /^time/i }), "12:00");
  await user.tab();
  expect(create()).toBeEnabled();
  await user.click(screen.getByRole("button", { name: "Campaign emoji" }));
  await user.click(await screen.findByTitle("grinning face"));
  expect(createEmoji).toHaveBeenCalledOnce();
  expect(create()).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Save as draft" }));
  await user.click(screen.getByRole("button", { name: /^Continue draft/ }));
  expect(create()).toBeEnabled();
});
