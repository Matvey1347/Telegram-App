import { Pagination } from "@/components/ui/pagination";
import type { FinancePageState as PageState } from "./finance-overview-pagination";

type PageMeta = {
  totalItems: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
};

export function clientPage(totalItems: number, state: PageState): PageMeta {
  const totalPages = Math.max(1, Math.ceil(totalItems / state.pageSize));
  return {
    totalItems,
    totalPages,
    hasNextPage: state.page < totalPages,
    hasPreviousPage: state.page > 1,
  };
}

export function FinancePagination({
  data,
  state,
  setState,
  loading,
}: {
  data: PageMeta;
  state: PageState;
  setState: (update: (value: PageState) => PageState) => void;
  loading: boolean;
}) {
  return (
    <Pagination
      page={state.page}
      pageSize={state.pageSize}
      totalItems={data.totalItems}
      totalPages={data.totalPages}
      hasNextPage={data.hasNextPage}
      hasPreviousPage={data.hasPreviousPage}
      loading={loading}
      onPageChange={(page) => setState((value) => ({ ...value, page }))}
      onPageSizeChange={(pageSize) => setState(() => ({ page: 1, pageSize }))}
    />
  );
}
