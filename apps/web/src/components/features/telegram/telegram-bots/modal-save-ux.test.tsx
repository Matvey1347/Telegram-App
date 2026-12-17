import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConfiguredSystemBotProfileModal } from "./configured-system-bot-profile-modal";
import { RuntimeProfileModal } from "./runtime-profile-modal";
import { TelegramBotActionModals } from "./telegram-bot-action-modals";
import { BotAdLinkDialog } from "./ads/bot-ad-placement-dialogs";

const bot = {
  id: "b1",
  label: "Bot",
  applicationType: "FINANCE",
  applications: [],
  runtimes: [],
} as never;

function expectBusy() {
  expect(screen.getByRole("status")).toBeInTheDocument();
  expect(screen.queryByText(/Processing|Creating…|Saving…|Connecting|Verifying/)).toBeNull();
}

describe("Telegram bot modals save UX", () => {
  it("runtime profile: loader while saving, no loader while idle (error keeps data)", () => {
    const props = { config: { environment: "LOCAL", bot } as never, onClose: vi.fn(), onSubmit: vi.fn() };
    const { rerender } = render(<RuntimeProfileModal {...props} saving={false} />);
    fireEvent.change(screen.getByPlaceholderText("Finance Bot"), { target: { value: "New name" } });
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<RuntimeProfileModal {...props} saving />);
    expectBusy();
    rerender(<RuntimeProfileModal {...props} saving={false} />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByDisplayValue("New name")).toBeInTheDocument();
  });

  it("create bot and runtime token modals show the body loader while saving", () => {
    const base = {
      createOpen: true, onCreateClose: vi.fn(), onCreate: vi.fn(),
      switching: null, switchingSaving: false, onSwitchClose: vi.fn(), onSwitch: vi.fn(),
      runtimeConfig: null, runtimeSaving: false, onRuntimeClose: vi.fn(), onRuntimeSave: vi.fn(),
      profileConfig: null, profileSaving: false, onProfileClose: vi.fn(), onProfileSave: vi.fn(),
      deleteConfirmation: null, onDeleteConfirmationClose: vi.fn(), onConfirmDelete: vi.fn(),
      deleteChoice: null, onDeleteChoiceClose: vi.fn(), onDeleteChoiceRuntime: vi.fn(), onDeleteChoiceBot: vi.fn(),
    };
    const { rerender } = render(<TelegramBotActionModals {...base} createSaving={false} />);
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<TelegramBotActionModals {...base} createSaving />);
    expectBusy();
    rerender(<TelegramBotActionModals {...base} createOpen={false} createSaving={false}
      runtimeConfig={{ bot, environment: "LOCAL" }} runtimeSaving />);
    expectBusy();
    rerender(<TelegramBotActionModals {...base} createOpen={false} createSaving={false}
      switching={bot} switchingSaving />);
    expectBusy();
  });

  it("configured profile modal shows the loader while saving", () => {
    render(<ConfiguredSystemBotProfileModal open applicationType="FINANCE" runtimes={[]} environment="LOCAL"
      saving onClose={vi.fn()} onEnvironmentChange={vi.fn()} onSubmit={vi.fn()} />);
    expectBusy();
  });

  it("invite link dialog shows the loader while pending", () => {
    render(<BotAdLinkDialog seed={{ title: "T" } as never} pending channels={[]} loading={false}
      channelsError={false} onClose={vi.fn()} onSave={vi.fn()} />);
    expectBusy();
  });

  it("while saving the primary button lives in the footer, is busy and the footer is disabled", () => {
    const props = { config: { environment: "LOCAL", bot } as never, onClose: vi.fn(), onSubmit: vi.fn() };
    render(<RuntimeProfileModal {...props} saving />);
    const button = screen.getByRole("button", { name: /Update bot name/ });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button.closest("footer")).not.toBeNull();
    expect(button.closest("fieldset[disabled]")).not.toBeNull();
  });

  it("submitting calls onSubmit once and error (saving false again) leaves the typed data", () => {
    const onSubmit = vi.fn();
    const props = { config: { environment: "LOCAL", bot } as never, onClose: vi.fn(), onSubmit };
    const { rerender } = render(<RuntimeProfileModal {...props} saving={false} />);
    fireEvent.change(screen.getByPlaceholderText("Finance Bot"), { target: { value: "Kept" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /Update bot name/ }));
    expect(onSubmit).toHaveBeenCalledWith({ name: "Kept" });
    rerender(<RuntimeProfileModal {...props} saving />);
    rerender(<RuntimeProfileModal {...props} saving={false} />);
    expect(screen.getByDisplayValue("Kept")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("runtime token modal submits from the footer button and keeps the token after an error", () => {
    const onRuntimeSave = vi.fn();
    const base = {
      createOpen: false, onCreateClose: vi.fn(), onCreate: vi.fn(), createSaving: false,
      switching: null, switchingSaving: false, onSwitchClose: vi.fn(), onSwitch: vi.fn(),
      runtimeConfig: { bot, environment: "LOCAL" } as never, onRuntimeClose: vi.fn(), onRuntimeSave,
      profileConfig: null, profileSaving: false, onProfileClose: vi.fn(), onProfileSave: vi.fn(),
      deleteConfirmation: null, onDeleteConfirmationClose: vi.fn(), onConfirmDelete: vi.fn(),
      deleteChoice: null, onDeleteChoiceClose: vi.fn(), onDeleteChoiceRuntime: vi.fn(), onDeleteChoiceBot: vi.fn(),
    };
    const { rerender } = render(<TelegramBotActionModals {...base} runtimeSaving={false} />);
    fireEvent.change(screen.getByPlaceholderText("123456:ABC..."), { target: { value: "1:tok" } });
    const submit = screen.getByRole("button", { name: /Connect runtime/ });
    expect(submit.closest("footer")).not.toBeNull();
    fireEvent.click(submit);
    expect(onRuntimeSave).toHaveBeenCalledWith("1:tok");
    rerender(<TelegramBotActionModals {...base} runtimeSaving />);
    expectBusy();
    rerender(<TelegramBotActionModals {...base} runtimeSaving={false} />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByDisplayValue("1:tok")).toBeInTheDocument();
  });
});

describe("Telegram bot modals: real save flows", () => {
  function Harness({ run }: { run: () => Promise<void> }) {
    const [config, setConfig] = useState<{ bot: never; environment: "LOCAL" } | null>({ bot, environment: "LOCAL" });
    const [saving, setSaving] = useState(false);
    return (
      <RuntimeProfileModal
        config={config as never}
        saving={saving}
        onClose={() => setConfig(null)}
        onSubmit={() => {
          setSaving(true);
          run().then(() => setConfig(null)).catch(() => undefined).finally(() => setSaving(false));
        }}
      />
    );
  }
  const submit = () => {
    fireEvent.change(screen.getByPlaceholderText("Finance Bot"), { target: { value: "Kept" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /Update bot name/ }));
  };

  it("success closes the window", async () => {
    render(<Harness run={() => Promise.resolve()} />);
    submit();
    expect(screen.getByRole("status")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: /Update bot name/ })).toBeNull());
  });

  it("failure keeps the window, the typed data and shows no loader", async () => {
    render(<Harness run={() => Promise.reject(new Error("x"))} />);
    submit();
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(screen.getByDisplayValue("Kept")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Update bot name/ })).toBeInTheDocument();
  });
});
