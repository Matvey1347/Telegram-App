import type { ReactNode } from "react";
import { EmptyState, ErrorState, LoadingState } from "./primitives";

type QueryContentStateProps = {
  children: ReactNode;
  isLoading: boolean;
  isError: boolean;
  isEmpty: boolean;
  loadingText?: string;
  loadingContent?: ReactNode;
  errorText?: string;
  emptyText?: string;
  onRetry?: () => void;
};

/**
 * Renders exactly one state for query-backed content.
 * Existing content wins over background loading/error states so refetches do not
 * replace useful data with a full-page placeholder.
 */
export function QueryContentState({
  children,
  isLoading,
  isError,
  isEmpty,
  loadingText,
  loadingContent,
  errorText,
  emptyText,
  onRetry,
}: QueryContentStateProps) {
  if (!isEmpty) return <>{children}</>;
  if (isLoading)
    return <>{loadingContent ?? <LoadingState text={loadingText} />}</>;
  if (isError) return <ErrorState text={errorText} onRetry={onRetry} />;
  return <EmptyState text={emptyText} />;
}
