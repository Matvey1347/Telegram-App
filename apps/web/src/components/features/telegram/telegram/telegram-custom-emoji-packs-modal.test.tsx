import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "@/test/render-with-i18n";
import { TelegramCustomEmojiPacksModal } from "./telegram-custom-emoji-packs-modal";

const pushToast = vi.fn();
const startOperation = vi.fn();
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast, startOperation }),
}));

const pack = {
  id: "pack-1",
  title: "Pack One",
  emojis: [],
} as never;

function setup(onImport: () => Promise<void>) {
  const onClose = vi.fn();
  renderWithI18n(
    <TelegramCustomEmojiPacksModal
      open
      onClose={onClose}
      packs={[pack]}
      onImport={onImport}
      onDetach={vi.fn()}
      onRefresh={vi.fn()}
    />,
  );
  return { onClose };
}

describe("TelegramCustomEmojiPacksModal save UX", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows body loader and disables the footer while importing, no loading toast", async () => {
    let resolve!: () => void;
    setup(() => new Promise<void>((r) => (resolve = r)));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "https://t.me/addemoji/x" } });
    fireEvent.click(screen.getByRole("button", { name: /^(Add|Добавить)/ }));
    await waitFor(() =>
      expect(document.querySelector('[aria-busy="true"]')).not.toBeNull(),
    );
    expect(startOperation).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^(Add|Добавить)/ })).toBeDisabled();
    resolve();
    await waitFor(() =>
      expect(document.querySelector('[aria-busy="true"]')).toBeNull(),
    );
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(pushToast).toHaveBeenCalledWith(expect.any(String), "success");
  });

  it("keeps the window open with the typed link and one error alert on failure", async () => {
    const { onClose } = setup(() => Promise.reject(new Error("bad pack")));
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "https://t.me/addemoji/x" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^(Add|Добавить)/ }));
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith("bad pack", "error"));
    expect(screen.getByRole("textbox")).toHaveValue("https://t.me/addemoji/x");
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(startOperation).not.toHaveBeenCalled();
  });
});
