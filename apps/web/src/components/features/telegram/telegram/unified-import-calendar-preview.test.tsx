import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "@/test/render-with-i18n";
import { UnifiedImportCalendarPreview } from "./unified-import-calendar-preview";

describe("UnifiedImportCalendarPreview", () => {
  it("shows named blue edit and red remove buttons for a scheduled operation", () => {
    const onChange = vi.fn();
    renderWithI18n(<UnifiedImportCalendarPreview
      manifest={{ version: 1, schedule: [{ action: "SCHEDULE", postId: "post-1", scheduledAt: "2026-09-16T08:10:00Z" }] }}
      previewItems={[{ ref: "post-1", action: "SCHEDULE", label: "Publication", valid: true, warnings: [], errors: [] }]}
      channelId="channel-1" channelTitle="Channel" disabled={false} onChange={onChange} onOpenNewPost={vi.fn()}
    />);
    expect(screen.getByRole("button", { name: "Edit publication date and time for Publication" })).toHaveClass("bg-blue-600");
    const remove = screen.getByRole("button", { name: "Remove this operation from import" });
    expect(remove).toHaveClass("border-red-700", "text-red-300");
    fireEvent.click(remove);
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ schedule: [] }));
  });
});
