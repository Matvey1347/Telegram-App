import Link from "@/components/navigation/link";
import { failureMessage } from "./ai-posting-test-console-model";
import { useUiText } from "@/i18n/ui-text";

export function AiPostingTestConsoleError({
  code,
  status,
}: {
  code: string;
  status?: number;
}) {
  const tx = useUiText();
  if (!code) return null;
  return (
    <p
      role="alert"
      className="rounded-lg border border-rose-900 bg-rose-950/30 p-3 text-sm text-rose-200"
    >
      {code === "AI_DISABLED" ? (
        <>
          {tx("AI is turned off for the workspace or for one of the AI Posting stages, or the provider key is not available. Check the")}{" "}
          <Link href="/ai/usage" className="underline">
            {tx("AI settings")}
          </Link>
          {tx(": the workspace and the categories Telegram Posting Plan, Text, Review and Image.")}
        </>
      ) : code === "AI_BUDGET_REQUIRED" ||
        code === "AI_BUDGET_EXHAUSTED" ||
        code === "AI_REQUEST_BUDGET_EXCEEDED" ? (
        <>
          {tx("Check the available spending limits in the")}{" "}
          <Link href="/ai/usage" className="underline">
            {tx("AI settings page")}
          </Link>
          .
        </>
      ) : (
        (failureMessage[code] ? tx(failureMessage[code]) :
        (status
          ? tx("The server answered with error {status}. If the model had started, the run and its finished stages are saved below.", { status })
          : tx("The action did not finish. Open the run below: it keeps the created posts and the reasons of the errors.")))
      )}
    </p>
  );
}
