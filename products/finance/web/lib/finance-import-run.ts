import { isAxiosError } from "axios";
import type { ConsumerFinanceImportRun } from "@telegram-system/shared";
import { consumerFinancePortabilityApi } from "@consumer-finance/web/lib/api/consumer-finance-portability-api";

const FIRST_READ_MS = 250;
const READ_MS = 1_000;
/** About a minute without an answer, longer than a deploy of the server takes to switch over. */
const MAX_FAILED_READS = 12;
const MAX_WAIT_MS = 8_000;

type Refusal = { code?: string; message?: string | string[]; path?: string };

export function importRefusal(error: unknown): Refusal | undefined {
  return isAxiosError<Refusal>(error) ? error.response?.data : undefined;
}

/** The server may have done the work although the page got no answer. */
function answerLost(error: unknown) {
  return (
    isAxiosError(error) && (!error.response || error.response.status >= 500)
  );
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const done = () => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = window.setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });
}

/**
 * Starts the import. When the answer is lost, or a repeated click finds the import running, the run of the same file
 * is taken over instead of an error. `null` means that the answer is lost and nothing runs: the import may have
 * ended already. Sending the file again is safe: the server knows a file it has imported.
 */
export async function startFinanceImport(input: {
  botId: string;
  file: File;
  mode: "ADD" | "REPLACE";
  replacementCommand?: string;
}): Promise<ConsumerFinanceImportRun | null> {
  try {
    return await consumerFinancePortabilityApi.startImport(input);
  } catch (error) {
    if (
      !answerLost(error) &&
      importRefusal(error)?.code !== "FINANCE_IMPORT_ALREADY_RUNNING"
    )
      throw error;
    const run = await consumerFinancePortabilityApi
      .currentImport(input.botId)
      .catch(() => null);
    if (
      run?.state === "RUNNING" &&
      run.fileName === input.file.name &&
      run.mode === input.mode
    )
      return run;
    if (answerLost(error)) return null;
    throw error;
  }
}

/**
 * Reads the run until it ends. `null` means the end cannot be told: the server no longer knows the run, or does not
 * answer. An aborted signal only stops the reading, never the import.
 */
export async function followFinanceImport(
  botId: string,
  first: ConsumerFinanceImportRun,
  onRun: (run: ConsumerFinanceImportRun) => void,
  signal: AbortSignal,
): Promise<ConsumerFinanceImportRun | null> {
  let run = first;
  let failed = 0;
  let pause = FIRST_READ_MS;
  while (run.state === "RUNNING") {
    await wait(pause, signal);
    if (signal.aborted) return null;
    try {
      const next = await consumerFinancePortabilityApi.currentImport(botId);
      if (signal.aborted || next?.id !== run.id) return null;
      run = next;
      failed = 0;
      pause = READ_MS;
      onRun(run);
    } catch (error) {
      failed += 1;
      if (!answerLost(error) || failed >= MAX_FAILED_READS) return null;
      pause = Math.min(READ_MS * 2 ** (failed - 1), MAX_WAIT_MS);
    }
  }
  return run;
}
