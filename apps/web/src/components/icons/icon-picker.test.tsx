import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IconPicker } from "./icon-picker";

const listIcons = vi.fn().mockResolvedValue([]);
const createEmoji = vi.fn();
const uploadIcon = vi.fn();
const createTemporaryImage = vi.fn();
const getIcon = vi.fn().mockResolvedValue({
  id: "saved-icon",
  type: "emoji",
  name: "Handshake",
  emoji: "🤝",
});

vi.mock("@/lib/api", () => ({
  iconsApi: {
    get: (...args: unknown[]) => getIcon(...args),
    list: (...args: unknown[]) => listIcons(...args),
    createEmoji: (...args: unknown[]) => createEmoji(...args),
    upload: (...args: unknown[]) => uploadIcon(...args),
    createTemporaryImage: (...args: unknown[]) => createTemporaryImage(...args),
  },
}));

describe("IconPicker", () => {
  it("selects an emoji and remembers it after reopening", async () => {
    localStorage.clear();
    const onEmojiChange = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}>
      <IconPicker defaultOpen onChange={vi.fn()} onEmojiChange={onEmojiChange} />
    </QueryClientProvider>);

    const emoji = await screen.findByTitle("grinning face");
    fireEvent.click(emoji);
    expect(onEmojiChange).toHaveBeenCalledWith("😀");
    fireEvent.click(screen.getByRole("button"));
    expect(await screen.findByTitle("grinning face")).toBeInTheDocument();
    expect(Object.values(localStorage).join(" ")).toContain("😀");
  });

  it("creates an emoji, reports pending and selects the returned icon", async () => {
    localStorage.clear();
    const icon = { id: "created", type: "emoji", name: "grinning face", emoji: "😀" };
    createEmoji.mockResolvedValueOnce(icon);
    const onChange = vi.fn();
    const onPendingChange = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}>
      <IconPicker defaultOpen onChange={onChange} onPendingChange={onPendingChange} />
    </QueryClientProvider>);

    fireEvent.click(await screen.findByTitle("grinning face"));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("created", expect.objectContaining({ value: "😀" })));
    expect(onPendingChange).toHaveBeenCalledWith(true);
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole("button")).toHaveTextContent("😀");
  });

  it("clears the optimistic emoji after creation fails", async () => {
    localStorage.clear();
    createEmoji.mockRejectedValueOnce(new Error("unavailable"));
    const onChange = vi.fn();
    const onPendingChange = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={client}>
      <IconPicker defaultOpen onChange={onChange} onPendingChange={onPendingChange} />
    </QueryClientProvider>);

    fireEvent.click(await screen.findByTitle("grinning face"));
    await waitFor(() => expect(onPendingChange).toHaveBeenLastCalledWith(false));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("button")).not.toHaveTextContent("😀");
  });

  it("ends the wait when its form closes before the emoji is saved", async () => {
    localStorage.clear();
    let answer = (_: unknown) => {};
    createEmoji.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const onChange = vi.fn();
    const onPendingChange = vi.fn();
    const { unmount } = render(<QueryClientProvider client={new QueryClient()}>
      <IconPicker defaultOpen onChange={onChange} onPendingChange={onPendingChange} />
    </QueryClientProvider>);
    fireEvent.click(await screen.findByTitle("grinning face"));
    await waitFor(() => expect(createEmoji).toHaveBeenLastCalledWith(expect.objectContaining({ emoji: "😀" })));
    unmount();
    expect(onPendingChange.mock.calls).toEqual([[true], [false]]);
    await act(async () => answer({ id: "late", type: "emoji", name: "grinning face", emoji: "😀" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(onPendingChange).toHaveBeenCalledTimes(2);
  });

  it("keeps the last of two quick choices and waits for it", async () => {
    localStorage.clear();
    const answers: ((icon: unknown) => void)[] = [];
    createEmoji.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
    const onChange = vi.fn();
    const onPendingChange = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}>
      <IconPicker defaultOpen onChange={onChange} onPendingChange={onPendingChange} />
    </QueryClientProvider>);
    fireEvent.click(await screen.findByTitle("grinning face"));
    fireEvent.click(screen.getByRole("button"));
    fireEvent.click(await screen.findByTitle("grinning face with big eyes"));
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => answers[0]({ id: "first", type: "emoji", name: "grinning face", emoji: "😀" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(onPendingChange).toHaveBeenLastCalledWith(true);
    await act(async () => answers[1]({ id: "second", type: "emoji", name: "grinning face with big eyes", emoji: "😃" }));
    expect(onChange.mock.calls.map(([id]) => id)).toEqual(["second"]);
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
    createEmoji.mockReset();
  });

  it("keeps a saved icon or no icon chosen after an emoji that is still being saved", async () => {
    localStorage.clear();
    let answer = (_: unknown) => {};
    createEmoji.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    listIcons.mockResolvedValue([{ id: "custom", type: "image", name: "Custom icon", imageUrl: "/custom.png" }]);
    const onChange = vi.fn();
    const onPendingChange = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}>
      <IconPicker defaultOpen onChange={onChange} onPendingChange={onPendingChange} />
    </QueryClientProvider>);
    const toggle = () => fireEvent.click(document.querySelector("button[aria-expanded]")!);
    const startEmoji = async () => {
      fireEvent.click(await screen.findByTitle("grinning face"));
      await waitFor(() => expect(onPendingChange).toHaveBeenLastCalledWith(true));
      toggle();
    };
    const lateAnswerKeeps = async (chosen: string | null) => {
      expect(onPendingChange).toHaveBeenLastCalledWith(false);
      await act(async () => answer({ id: "late", type: "emoji", name: "grinning face", emoji: "😀" }));
      expect(onChange.mock.lastCall?.[0]).toBe(chosen);
    };
    await startEmoji();
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: "Custom icon" } });
    fireEvent.click(await screen.findByTitle("Custom icon"));
    await lateAnswerKeeps("custom");
    toggle();
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: "" } });
    await startEmoji();
    fireEvent.click(screen.getByRole("button", { name: /remove/i }));
    await lateAnswerKeeps(null);
    listIcons.mockResolvedValue([]);
    createEmoji.mockReset();
  });

  it("selects a saved custom icon and closes the picker", async () => {
    localStorage.clear();
    listIcons.mockResolvedValue([{ id: "custom", type: "image", name: "Custom icon", imageUrl: "/custom.png" }]);
    const onChange = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}>
      <IconPicker defaultOpen onChange={onChange} />
    </QueryClientProvider>);
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: "Custom icon" } });
    fireEvent.click(await screen.findByTitle("Custom icon"));
    expect(onChange).toHaveBeenCalledWith("custom", expect.objectContaining({ url: "/custom.png" }));
    expect(screen.queryByPlaceholderText(/search/i)).not.toBeInTheDocument();
    listIcons.mockResolvedValue([]);
  });

  it("keeps the upload tab empty and re-enables upload after a failed upload", async () => {
    uploadIcon.mockRejectedValueOnce(new Error("too large"));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const { container } = render(<QueryClientProvider client={client}>
      <IconPicker defaultOpen onChange={vi.fn()} />
    </QueryClientProvider>);
    fireEvent.click(await screen.findByRole("button", { name: /upload/i }));
    const input = container.ownerDocument.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "a.png", { type: "image/png" })] } });
    await waitFor(() => expect(uploadIcon).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(input.parentElement?.querySelector("button[disabled]")).toBeNull());
    expect(container.ownerDocument.querySelector("img[src]")).toBeNull();
  });

  it("uploads a new image and selects its saved avatar", async () => {
    const file = new File(["image"], "avatar.png", { type: "image/png" });
    uploadIcon.mockResolvedValueOnce({ imageUrl: "https://test.invalid/avatar.png" });
    createTemporaryImage.mockResolvedValueOnce({
      id: "avatar-icon", type: "image", name: "avatar", imageUrl: "https://test.invalid/avatar.png",
    });
    const onChange = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const { container } = render(<QueryClientProvider client={client}>
      <IconPicker defaultOpen onChange={onChange} />
    </QueryClientProvider>);
    fireEvent.click(await screen.findByRole("button", { name: /upload/i }));
    const input = container.ownerDocument.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByRole("button", { name: "Use once" })).toBeVisible();
    expect(uploadIcon.mock.calls.at(-1)?.[0]).toBe(file);
    fireEvent.click(screen.getByRole("button", { name: "Use once" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("avatar-icon", expect.objectContaining({ type: "image", url: "https://test.invalid/avatar.png" })));
    expect(createTemporaryImage.mock.calls.at(-1)?.[0]).toEqual({ imageUrl: "https://test.invalid/avatar.png", fileName: "avatar" });
  });

  it("closes on Escape and returns to the closed trigger", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}>
      <IconPicker defaultOpen onChange={vi.fn()} />
    </QueryClientProvider>);
    expect(await screen.findByPlaceholderText(/search/i)).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByPlaceholderText(/search/i)).not.toBeInTheDocument());
  });

  it("resolves and displays a persisted icon id before opening the picker", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={client}>
        <IconPicker compact iconId="saved-icon" onChange={vi.fn()} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("🤝")).toBeInTheDocument();
    expect(getIcon).toHaveBeenCalledWith("saved-icon");
  });

  it("renders the picker above a parent modal layer", () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={client}>
        <div className="fixed z-[90]">
          <IconPicker compact onChange={vi.fn()} />
        </div>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button"));
    const parentModal = document.querySelector('[class~="z-[90]"]');
    const picker = document.body.querySelector('[class*="z-[100]"]');

    expect(parentModal).toBeInTheDocument();
    expect(picker).toHaveClass("z-[100]");
  });

  it("shows the selected emoji in a compact picker without a saved icon id", () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={client}>
        <IconPicker
          compact
          buttonLabel="⚡"
          onChange={vi.fn()}
          onEmojiChange={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByRole("button")).toHaveTextContent("⚡");
    expect(screen.getByRole("button")).not.toHaveTextContent("+");
  });

  it("uses a plus glyph for an empty emoji-only trigger and keeps its accessible label", () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={client}>
        <IconPicker
          compact
          iconOnly
          buttonLabel="Add emoji"
          ariaLabel="Choose emoji"
          onChange={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const button = screen.getByRole("button", { name: "Choose emoji" });
    expect(button.querySelector("svg")).toBeInTheDocument();
    expect(button).not.toHaveTextContent("Add emoji");
  });
});
