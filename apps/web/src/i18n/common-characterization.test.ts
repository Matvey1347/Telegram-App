import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import en from "./locales/en/common";
import actions from "./locales/en/common-actions";
import feedback from "./locales/en/common-feedback";
import navigation from "./locales/en/common-navigation";
import ru from "./locales/ru/common";
import { interpolateTranslation } from "./types";

describe("common locale catalog", () => {
  it("preserves navigation copy in the public English catalog", () => {
    expect(Object.fromEntries([
      "common.previous", "common.next", "common.pagination.label",
      "common.pagination.previous", "common.pagination.next", "common.pagination.goToPage",
      "common.pagination.pageOf", "common.pagination.showing", "common.pagination.rowsPerPage",
    ].map((key) => [key, en[key as keyof typeof en]]))).toEqual({
      "common.previous": "Previous",
      "common.next": "Next",
      "common.pagination.label": "Pagination",
      "common.pagination.previous": "Previous page",
      "common.pagination.next": "Next page",
      "common.pagination.goToPage": "Go to page {page}",
      "common.pagination.pageOf": "Page {page} of {total}",
      "common.pagination.showing": "Showing {from} to {to} of {total} results",
      "common.pagination.rowsPerPage": "Rows per page",
    });
  });

  it("preserves pagination translations and interpolation in both locales", () => {
    expect(interpolateTranslation(en["common.pagination.showing"], { from: 1, to: 10, total: 25 }))
      .toBe("Showing 1 to 10 of 25 results");
    expect(interpolateTranslation(ru["common.pagination.showing"], { from: 1, to: 10, total: 25 }))
      .toBe("Показано с 1 по 10 из 25");
    expect(interpolateTranslation(en["common.pagination.pageOf"], { page: 2, total: 5 }))
      .toBe("Page 2 of 5");
    expect(interpolateTranslation(ru["common.pagination.pageOf"], { page: 2, total: 5 }))
      .toBe("Страница 2 из 5");
  });

  it("preserves action copy in the public English catalog", () => {
    const expected = {
      "common.save": "Save",
      "common.cancel": "Cancel",
      "common.delete": "Delete",
      "common.edit": "Edit",
      "common.add": "Add",
      "common.close": "Close",
      "common.clear": "Clear",
      "common.search": "Search",
      "common.refresh": "Refresh",
      "common.open": "Open",
      "common.remove": "Remove",
      "common.import": "Import",
      "common.copy": "Copy",
      "common.replace": "Replace",
      "common.done": "Done",
      "common.select": "Select",
      "common.closeDialog": "Close dialog",
      "common.closeNotification": "Close notification",
      "common.stopOperation": "Stop operation",
      "common.confirmAction": "Confirm",
      "common.confirmActionQuestion": "Are you sure: {name}?",
      "common.confirm.removeMember.question": "remove member {name}",
      "common.confirm.removeMember.label": "Remove member",
      "common.confirm.removeMember.description": "The member will lose access to this workspace.",
      "common.confirm.deleteNetwork.question": "delete network {name}",
      "common.confirm.deleteNetwork.label": "Delete",
      "common.confirm.deleteNetwork.description": "Channels stay connected; only the network is removed.",
      "common.confirm.disconnectAccount.question": "disconnect the notification account",
      "common.confirm.disconnectAccount.label": "Disconnect account",
      "common.confirm.disconnectGroup.question": "disconnect the notification group",
      "common.confirm.disconnectGroup.label": "Disconnect group",
      "common.confirm.disconnectNotifications.description": "Notifications stop arriving until you connect a recipient again.",
    };
    expect(actions).toEqual(expected);
    for (const [key, value] of Object.entries(expected)) expect(en[key as keyof typeof en]).toBe(value);
    expect(interpolateTranslation(en["common.confirmActionQuestion"], { name: "x" })).toBe("Are you sure: x?");
    expect(interpolateTranslation(ru["common.confirm.removeMember.question"], { name: "x" })).toContain("x");
  });

  it("preserves feedback copy in the public English catalog", () => {
    const expected = {
      "common.loading": "Loading…",
      "common.noData": "No data",
      "common.noResults": "No results",
      "common.searching": "Searching…",
      "common.saving": "Saving…",
      "common.waitingForServer": "Waiting for the server…",
      "common.successful": "successful",
      "common.failed": "failed",
      "common.skipped": "skipped",
      "common.completed": "Completed",
      "common.operation.loading": "Working…",
      "common.operation.success": "Action completed.",
      "common.operation.info": "Operation completed.",
      "common.loadingTranslations": "Loading translations…",
      "common.deleted": "Deleted.",
      "common.feedback.created": "Created successfully.",
      "common.feedback.saved": "Saved successfully.",
      "common.feedback.deleted": "Deleted successfully.",
      "common.error.short": "Something went wrong.",
      "common.empty": "No data yet.",
      "common.success": "Success",
      "common.information": "Information",
      "common.processing": "Processing",
      "common.error.generic": "Something went wrong. Please try again.",
      "common.error.server": "The server could not complete this action. Please try again.",
      "common.error.network": "Could not connect to the server. Check your connection and try again.",
    };
    expect(feedback).toEqual(expected);
    for (const [key, value] of Object.entries(expected)) expect(en[key as keyof typeof en]).toBe(value);
  });

  it("keeps split parts free of spread collisions", () => {
    const source = readFileSync(join(__dirname, "locales/en/common.ts"), "utf8");
    const partKeys = [...Object.keys(navigation), ...Object.keys(actions), ...Object.keys(feedback)];
    expect(new Set(partKeys).size).toBe(partKeys.length);
    expect(partKeys.filter((key) => source.includes(`"${key}":`))).toEqual([]);
  });
});
