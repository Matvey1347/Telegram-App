import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RECENT_KEY } from "./icon-picker-utils";
import { IconPicker } from "./icon-picker";

const listIcons = vi.fn();

vi.mock("@/lib/api", () => ({
  iconsApi: { list: (...args: unknown[]) => listIcons(...args) },
}));

const custom = { id: "custom", type: "image", name: "grinning logo", imageUrl: "/custom.png" };

function renderPicker(props: Partial<React.ComponentProps<typeof IconPicker>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>
    <IconPicker defaultOpen onChange={vi.fn()} uiLocale="en" {...props} />
  </QueryClientProvider>);
}

const search = (value: string) =>
  fireEvent.change(screen.getByPlaceholderText(/search|поиск/i), { target: { value } });

describe("IconPicker result sections", () => {
  beforeEach(() => {
    localStorage.clear();
    listIcons.mockReset().mockResolvedValue([custom]);
  });

  it("shows recent, standard and custom sections with section shortcuts", async () => {
    localStorage.setItem(RECENT_KEY, JSON.stringify([
      { kind: "standard", name: "grinning face", emoji: "😀", category: "people", keywords: [] },
    ]));
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderPicker();

    expect(await screen.findByTitle("grinning logo")).toBeInTheDocument();
    expect(await screen.findAllByTitle("grinning face")).toHaveLength(2);
    expect(screen.getByText("Recent", { selector: "p" })).toBeInTheDocument();
    const shortcut = screen.getByRole("button", { name: "Custom" });
    fireEvent.click(shortcut);
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    expect(shortcut.className).toContain("border-blue-500");
  });

  it("merges standard and custom search results and hides section shortcuts", async () => {
    renderPicker();
    search("grinning");

    expect(await screen.findByTitle("grinning logo")).toBeInTheDocument();
    expect(screen.getByTitle("grinning face")).toBeInTheDocument();
    expect(screen.getByText("Results")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Custom" })).not.toBeInTheDocument();
  });

  it("shows the localized empty result in Russian", async () => {
    listIcons.mockResolvedValue([]);
    renderPicker({ uiLocale: "ru" });
    search("zzzz-nothing");

    expect(await screen.findByText("Эмодзи не найдены.")).toBeInTheDocument();
  });
});
