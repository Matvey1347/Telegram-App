import type { TelegramAiPostingImageSearchRound } from "@telegram-system/shared";
import { useUiText, type UiText } from "@/i18n/ui-text";
import { money, subscriptionNote, totalCost, type Publication } from "./ai-posting-test-console-model";

const stages = {
  planning: "Planning",
  text: "Text",
  review: "Text review",
  image: "Media",
};
const searchOutcome: Record<TelegramAiPostingImageSearchRound["outcome"], string> = {
  SELECTED: "Image chosen",
  NO_RESULTS: "No new results",
  NO_USABLE_IMAGES: "No usable files",
  NO_MATCH: "No candidate passed the review",
  REVIEW_UNAVAILABLE: "Review unavailable",
};

function operationLabel(operation: Publication["operations"][number], number: number, tx: UiText) {
  if (operation.textStep === "SHORTEN") return tx("Shortening the caption");
  switch (operation.mediaStep) {
    case "WEB_SEARCH": return tx("Image search on the web");
    case "SEARCH_REVIEW": return tx("Rating the found images");
    case "REFERENCE_REVIEW": return tx("Studying the references");
    case "GENERATION_REVIEW": return tx("Checking the generated image");
    case "GENERATE": return tx("Image generation");
  }
  if (operation.category === "TELEGRAM_POSTING_IMAGE") return tx("Image generation");
  if (operation.category === "TELEGRAM_POSTING_REVIEW" && operation.stage === "image")
    return tx("Visual check");
  return operation.stage === "planning" ? tx("Shared by the batch") : tx("Request {number}", { number });
}

export function AiPostingPublicationCosts({ post }: { post: Publication }) {
  const tx = useUiText();
  const total = totalCost(post.costs);
  const mediaSearch = post.mediaSearch;
  return (
    <details className="rounded-lg border border-neutral-800 p-3">
      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-sm">
        <span>{tx("Models and costs")}</span>
        <strong className="text-neutral-200">
          {tx("This post:")} {total === null ? tx("cost not calculated") : `${money(total)}${subscriptionNote(post.operations, tx)}`}
        </strong>
      </summary>
      <div className="mt-3 space-y-3 text-xs text-neutral-300">
        {Object.entries(stages).map(([stage, name]) => {
          const label = tx(name);
          const operations = post.operations.filter((operation) => operation.stage === stage);
          const attempts = operations.filter((operation) => operation.textStep !== "SHORTEN").length;
          return (
            <section key={stage} aria-label={label} className="space-y-1 border-t border-neutral-800 pt-2">
              <h4 className="flex flex-wrap justify-between gap-2 font-semibold text-neutral-100">
                <span>{label}{stage === "text" && attempts > 0 && ` · ${tx("Attempts: {count}", { count: attempts })}`}</span>
                <span>{money(post.costs[stage])}{subscriptionNote(operations, tx)}</span>
              </h4>
              {operations.map((operation, index) => (
                <div key={index} className="space-y-1 break-words">
                  <p>
                    {operationLabel(operation, index + 1, tx)}
                    {operation.attempt !== undefined && stage !== "planning" && ` · ${tx("attempt {number}", { number: operation.attempt })}`}
                    {" · "}{operation.model}{operation.provider === "chatgpt" && ` · ${tx("subscription")}`}{" · "}
                    {stage === "planning" ? `${tx("for the whole batch")} ` : null}
                    {operation.pricingStatus === "NOT_SENT" && operation.actualCost === null
                      ? tx("$0 (not sent)")
                      : money(operation.actualCost)}
                    {operation.status !== "SUCCEEDED" && ` · ${operation.status}`}
                    {operation.editorialOutcome === "REVISE" && ` · ${tx("needs work")}`}
                    {operation.editorialOutcome === "APPROVED" && ` · ${tx("accepted")}`}
                    {operation.editorialOutcome === "INVALID" && ` · ${tx("invalid review answer")}`}
                  </p>
                  {(operation.inputTokens != null || operation.outputTokens != null || operation.cachedInputTokens != null) && (
                    <p className="text-neutral-400">
                      {tx("Tokens · input {count}", { count: operation.inputTokens ?? "—" })}
                      {operation.cachedInputTokens != null && ` · ${tx("from cache {count}", { count: operation.cachedInputTokens })}`}
                      {` · ${tx("output {count}", { count: operation.outputTokens ?? "—" })}`}
                    </p>
                  )}
                  {operation.editorialNote && <p className="text-neutral-400">{operation.editorialNote}</p>}
                </div>
              ))}
              {stage === "image" && mediaSearch && (
                <div className="space-y-2 pt-1">
                  {mediaSearch.brief && <p className="break-words text-neutral-400">{tx("Search criteria")} · {mediaSearch.brief}</p>}
                  {mediaSearch.rounds.map((round, index) => (
                    <div key={index} className="space-y-1 rounded-md bg-neutral-900 p-2">
                      <p className="font-medium">{tx("Search {number}", { number: index + 1 })} · {tx(searchOutcome[round.outcome])}</p>
                      {round.queries.map((query, queryIndex) => (
                        <p key={queryIndex} className="break-words text-neutral-400">
                          {query.domain ?? (query.catalog === "pinterest" ? "Pinterest" : query.catalog === "wordpress-photos" ? "WordPress Photo Directory"
                            : query.catalog === "wikimedia" ? "Wikimedia Commons" : query.catalog === "openai" ? tx("OpenAI · the whole web") : "Openverse / Wikimedia Commons")}
                          {" · "}{query.text}{` · ${tx("page {number}", { number: query.page })}`}
                          {query.unavailable ? ` · ${tx("catalog unavailable")}` : ` · ${tx("results: {count}", { count: query.candidates })}`}
                        </p>
                      ))}
                      <p>{tx("Loaded for review: {inspected} · usable: {usable}", { inspected: round.inspected, usable: round.usable })}</p>
                      {round.observation && <p className="break-words">{round.observation}</p>}
                    </div>
                  ))}
                </div>
              )}
              {stage === "image" && !mediaSearch && post.imageSearchQuery && post.mediaMode !== "ai" && (
                <p className="break-words text-neutral-400">{tx("Query")} · {post.imageSearchQuery}</p>
              )}
              {stage === "image" && post.imagePrompt && (post.mediaMode === "ai" || post.imageSourceId === "openai-image-generation") && (
                <p className="break-words text-neutral-400">{tx("Description for generation")} · {post.imagePrompt}</p>
              )}
            </section>
          );
        })}
      </div>
    </details>
  );
}
