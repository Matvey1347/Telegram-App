"use client";
import { useLeadText } from "./lead-copy";
import { useQualificationText } from "./qualification-copy";
import { useRef, useState } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  LEAD_AD_CLASSES,
  type LeadDiscoveryConfig,
  type LeadFeedFilter,
} from "@telegram-system/shared";
import { Button, FormField, Select } from "@/components/ui/primitives";
import { leadDiscoveryApi } from "@/lib/features/growth/lead-discovery-api";
import {
  invalidateLeadResults,
  leadKeys,
  leadQueryPolicy,
} from "@/lib/features/growth/lead-discovery-query";
import { aiKeys } from "@/lib/features/operations/ai-query-keys";
import { LeadSourceFilter } from "./lead-source-filter";
import { LeadObservationCard } from "./lead-observation-card";
import { LeadQueryState } from "./lead-query-state";
import { useUiText } from "@/i18n/ui-text";
export function LeadFeed({
  workspace,
  config,
}: {
  workspace: string;
  config: LeadDiscoveryConfig;
}) {
  const tx = useUiText();
  const t = useLeadText();
  const riskText = useQualificationText();
  const client = useQueryClient();
  const [filter, setFilter] = useState<LeadFeedFilter>({ limit: 50 });
  const [draftFilter, setDraftFilter] = useState({
    classification: "",
    reviewStatus: "",
    riskStatus: "",
  });
  const [source, setSource] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [limitError, setLimitError] = useState(false);
  const query = useInfiniteQuery({
    queryKey: leadKeys.feed(workspace, filter),
    queryFn: ({ pageParam, signal }) =>
      leadDiscoveryApi.feed({ ...filter, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (p) =>
      p.hasMore ? (p.nextCursor ?? undefined) : undefined,
    ...leadQueryPolicy,
  });
  const analyzing = useRef(false);
  const analyze = useMutation({
    mutationFn: () => leadDiscoveryApi.analyze(selected),
    onSuccess: async () => {
      setSelected([]);
      await invalidateLeadResults(client, workspace);
    },
    onSettled: () =>
      client.invalidateQueries({
        queryKey: aiKeys.analytics(workspace),
        refetchType: "active",
      }),
    retry: false,
  });
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section className="min-w-0 space-y-4">
      <p className="text-sm text-neutral-400">
        {tx("Refreshing channels only loads publications. To find ads, select up to five publications and run the analysis: AI determines the type and finds explicitly listed contacts. Results and candidates need your review.")}
      </p>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setSelected([]);
          setFilter({
            limit: 50,
            sourceId: source || undefined,
            classification: draftFilter.classification || undefined,
            reviewStatus: (draftFilter.reviewStatus ||
              undefined) as LeadFeedFilter["reviewStatus"],
            riskStatus: (draftFilter.riskStatus ||
              undefined) as LeadFeedFilter["riskStatus"],
          });
        }}
      >
        <LeadSourceFilter
          workspace={workspace}
          value={source}
          onChange={setSource}
        />
        <FormField label={t("Classification")}>
          <Select
            aria-label={tx("Advertisement classification")}
            name="classification"
            value={draftFilter.classification}
            onChange={(e) =>
              setDraftFilter({ ...draftFilter, classification: e.target.value })
            }
          >
            <option value="">{t(tx("All classes"))}</option>
            {LEAD_AD_CLASSES.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </Select>
        </FormField>
        <FormField label={t(tx("Evidence review"))}>
          <Select
            aria-label={t(tx("Evidence review"))}
            name="reviewStatus"
            value={draftFilter.reviewStatus}
            onChange={(e) =>
              setDraftFilter({ ...draftFilter, reviewStatus: e.target.value })
            }
          >
            <option value="">{t(tx("All reviews"))}</option>
            {["PENDING", "APPROVED", "REJECTED"].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </Select>
        </FormField>
        <FormField label={t(tx("Risk status"))}>
          <Select
            aria-label={tx("Feed risk status")}
            name="riskStatus"
            value={draftFilter.riskStatus}
            onChange={(e) =>
              setDraftFilter({ ...draftFilter, riskStatus: e.target.value })
            }
          >
            <option value="">{t(tx("All risk states"))}</option>
            {["NEEDS_REVIEW", "ACCEPTABLE", "SUSPICIOUS", "REJECTED"].map(
              (v) => (
                <option key={v} value={v}>{riskText(v)}</option>
              ),
            )}
          </Select>
        </FormField>
        <Button
          className="max-w-full !whitespace-normal"
          variant="secondary"
          type="submit"
        >
          {t(tx("Apply feed filters"))}
        </Button>
      </form>
      {config.canAnalyze ? (
        <Button
          className="max-w-full !whitespace-normal"
          disabled={!config.enabled || !selected.length || analyze.isPending}
          onClick={() => {
            if (analyzing.current || !selected.length) return;
            analyzing.current = true;
            analyze.mutate(undefined, {
              onSettled: () => {
                analyzing.current = false;
              },
            });
          }}
        >
          {analyze.isPending
            ? tx("Analyzing selected materials…")
            : tx("Analyze {count} selected materials", { count: selected.length })}
        </Button>
      ) : null}
      {limitError ? (
        <p role="alert" className="text-sm text-amber-200">
          {t(tx("Select no more than 5 materials."))}
        </p>
      ) : null}
      {analyze.isError ? (
        <p role="alert" className="text-sm text-amber-200">
          {t(
            tx("Analysis could not complete. Check AI budgets, permissions, source/AI grants and held usage. No automatic paid retry occurs."),
          )}
        </p>
      ) : null}
      {analyze.data ? (
        <p role="status" className="text-sm">
          {tx("Analyzed")}{" "}{analyze.data.analyzed}{" "}{tx("· Extracted")}{" "}{analyze.data.extracted}{" "}
          {tx("· Skipped unchanged")}{" "}{analyze.data.skipped}{" "}{tx("· Unknown")}{" "}
          {analyze.data.unknown}{" "}{tx("· Failed")}{" "}{analyze.data.failed}
        </p>
      ) : null}
      {analyze.data?.failed ? (
        <p role="alert" className="text-sm text-amber-200">
          {analyze.data.failures?.some((failure) =>
            failure.code.includes("EVIDENCE"),
          )
            ? tx("AI did not support its conclusion with quotes from the publication. The result is not saved as verified. There will be no automatic second charge.")
            : tx("Some publications could not be analyzed. Check source access and the AI spend log. There will be no automatic second charge.")}
        </p>
      ) : null}
      <LeadQueryState
        loading={query.isLoading}
        error={query.isError}
        empty={query.isSuccess && !items.length}
        onRetry={() => void query.refetch()}
      />
      {items.map((v) => (
        <LeadObservationCard
          key={v.id}
          observation={v}
          workspace={workspace}
          canReview={config.canReview}
          selected={selected.includes(v.id)}
          onSelect={
            config.canAnalyze
              ? (checked) => {
                  const next = checked
                    ? [...selected, v.id]
                    : selected.filter((id) => id !== v.id);
                  if (next.length > 5) setLimitError(true);
                  else {
                    setSelected(next);
                    setLimitError(false);
                  }
                }
              : undefined
          }
        />
      ))}
      {query.hasNextPage ? (
        <Button
          className="max-w-full !whitespace-normal"
          variant="secondary"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {t(tx("Load more materials"))}
        </Button>
      ) : null}
    </section>
  );
}
