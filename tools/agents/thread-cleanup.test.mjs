import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanupNote, finishedThreads } from "./thread-cleanup.mjs";

const row = (threadId, title, extra = {}) => ({ threadId, title, status: "completed", settledAt: null, ...extra });

test("a new executor replaces only the stopped threads of its own task that wait for nobody (Issue 150)", () => {
  const threads = [
    row("done", "R1 · a"), row("failed", "V1 · b", { status: "failed" }), row("stopped", "R1 · c", { status: "interrupted" }), row("review", "Review R1 · PR 5"),
    row("other", "R10 · a"), row("chat", "Главный координатор 1"), row("settled", "R1 · e", { settledAt: "2026-12-27T21:00:00Z" }), row("running", "R1 · f", { status: "running" }),
    row("limited", "R1 · g", { status: "limited" }), row("pinned", "R1 · h", { pinned: true }), row("snoozed", "R1 · i", { snoozed: true }),
    row("asks", "R1 · j", { waitingForInput: true }), row("waits", "R1 · k", { blockedOnThreadWait: true }), row("watches", "R1 · l", { pendingBackgroundTasks: [{}] }),
  ];
  assert.deepEqual(finishedThreads(threads, 1).map((t) => t.threadId), ["done", "failed", "stopped", "review"]);
});

test("the note names the threads and forbids deleting; without threads it is empty", () => {
  assert.equal(cleanupNote([]), "");
  assert.match(cleanupNote([{ threadId: "mcp:1" }, { threadId: "mcp:2" }]), /settle[\s\S]*mcp:1, mcp:2[\s\S]*не удаляй/);
});
