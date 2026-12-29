// Development-only: a new executor replaces the stopped threads of its task, so it
// takes them off the owner's T3 list. The t3 CLI cannot settle a thread, only an
// agent's t3_thread_organize can. Settling hides a thread; nothing is deleted.
// Threads of other tasks: the scheduled T3 cleanup.
const STOPPED = ["completed", "failed", "interrupted", "cancelled"];
const EXECUTOR = /^(?:Review )?(?:R|V)(\d+)\b/;

// `t3 thread list` rows of the task's executors and reviewers that stopped and wait for nobody.
export const finishedThreads = (threads, taskId) => threads.filter((t) => Number(EXECUTOR.exec(t.title)?.[1]) === taskId
  && STOPPED.includes(t.status) && !t.settledAt && !t.pinned && !t.snoozed && !t.waitingForInput && !t.blockedOnThreadWait && !t.pendingBackgroundTasks?.length);

export const cleanupNote = (threads) => (threads.length ? `

Уборка списка T3: прошлые треды этой задачи остановились, ты их заменяешь. Прочитав из них нужное, вызови для каждого
t3_thread_organize с action "settle" и его threadId: ${threads.map((t) => t.threadId).join(", ")}.
Ничего не удаляй и не архивируй; тред, который снова работает, пропусти. Нет инструмента: пропусти уборку.
` : "");
