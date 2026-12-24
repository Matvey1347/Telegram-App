"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Filter, Landmark, Pencil, Plus, Tags, Trash2 } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { CardActionsMenu, CardMenuAction } from "@/components/ui/card-actions-menu";
import { Button, Card, Modal, PageHeader, Row, SegmentedControl } from "@/components/ui/v2/primitives";
import { useAuth } from "@/hooks/use-auth";
import { accountsApi, type TransactionType } from "@/lib/api";
import { accountKeys } from "@/lib/query-keys";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { AccountsV2, TotalHeroV2 } from "../../accounts/v2/accounts-v2";
import type { AccountScope } from "../account-groups";
import { useFinanceEditors } from "../use-finance-editors";
import { loadPages, NO_FILTERS } from "./operations-feed";
import { OperationsV2 } from "./operations-v2";
import styles from "./money-v2.module.css";

function useScopeAccounts(scope: AccountScope, currency?: string) {
  const query = { scope, pageSize: 100 };
  return useQuery({
    queryKey: accountKeys.accountPage({ ...query, every: true }, currency),
    // Every account: the screen has no pager and the shares need the whole list.
    queryFn: () => loadPages(Infinity, (page) => accountsApi.listPage({ ...query, page, displayCurrency: currency })),
    enabled: Boolean(currency),
  });
}

/** "Money" of the v2 design: total, accounts and operations over the classic queries and forms. */
export function MoneyV2() {
  const ru = useOptionalI18n()?.locale === "ru";
  const { workspace } = useAuth();
  const currency = useFinanceDisplay().currency ?? workspace?.primaryCurrency;
  const router = useRouter();
  const [view, setView] = useState<"accounts" | "operations" | "categories">("accounts");
  const [recording, setRecording] = useState(false);
  const [filters, setFilters] = useState(NO_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [categoryType, setCategoryType] = useState<TransactionType>("expense");
  const mine = useScopeAccounts("mine", currency);
  const all = useScopeAccounts("all", currency);
  const archived = useScopeAccounts("archived", currency);
  const editors = useFinanceEditors({
    categoryType,
    accountsNeeded: view === "operations",
    fallbackAccounts: all.data?.items,
    timezone: workspace?.timezone,
  });
  const { setEditor } = editors;
  const categories = editors.categoryList.data ?? [];
  const filtered = Object.entries(filters).some(([key, value]) => value.trim() && value !== NO_FILTERS[key as keyof typeof NO_FILTERS]);
  const record = (target: Parameters<typeof setEditor>[0]) => {
    setRecording(false);
    setEditor(target);
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title={view === "categories" ? (ru ? "Категории" : "Categories") : (ru ? "Деньги" : "Money")}
        filter={filtered && view === "operations" ? { label: ru ? "Отбор включён" : "Filtered", clear: () => setFilters(NO_FILTERS) } : undefined}
        menu={{
          label: ru ? "Ещё" : "More",
          children: (
            <>
              {view === "operations" && <CardMenuAction label={ru ? "Поиск и отбор" : "Search and filters"} icon={<Filter size={16} />} onClick={() => setFiltersOpen((open) => !open)} />}
              <CardMenuAction label={ru ? "Перевод между счетами" : "Transfer between accounts"} icon={<ArrowLeftRight size={16} />} onClick={() => setEditor({ kind: "transfer" })} />
              <CardMenuAction label={ru ? "Новый счёт" : "New account"} icon={<Landmark size={16} />} onClick={() => setEditor({ kind: "account" })} />
              <CardMenuAction label={ru ? "Категории" : "Categories"} icon={<Tags size={16} />} onClick={() => setView("categories")} />
            </>
          ),
        }}
      />
      <SegmentedControl
        tabs
        ariaLabel={ru ? "Раздел" : "Section"}
        value={view}
        onChange={(next) => (next === "analytics" ? router.push("/analytics") : setView(next))}
        options={[
          { value: "accounts", label: ru ? "Счета" : "Accounts" },
          { value: "operations", label: ru ? "Операции" : "Operations" },
          { value: "analytics" as const, label: ru ? "Аналитика" : "Analytics" },
          ...(view === "categories" ? [{ value: "categories" as const, label: ru ? "Категории" : "Categories" }] : []),
        ]}
      />
      {view === "accounts" && <TotalHeroV2 ru={ru} />}
      {view !== "categories" ? (
        <Button onClick={() => setRecording(true)}><Plus size={20} />{ru ? "Записать деньги" : "Record money"}</Button>
      ) : (
        <Button onClick={() => setEditor({ kind: "category" })}><Plus size={20} />{ru ? "Новая категория" : "New category"}</Button>
      )}
      {view === "accounts" && (all.error ? (
        <p role="alert" className="text-rose-300">{ru ? "Не удалось загрузить счета" : "Failed to load accounts"}</p>
      ) : (
        <AccountsV2
          ru={ru}
          mine={mine.data?.items ?? []}
          all={all.data?.items ?? []}
          archived={archived.data?.items ?? []}
          onOpen={(accountId) => {
            setFilters({ ...NO_FILTERS, accountId });
            setView("operations");
          }}
          onEdit={(item) => setEditor({ kind: "account", item })}
          onArchive={(id) => editors.archiveAccount.mutate(id)}
          onRestore={(id) => editors.restoreAccount.mutate(id)}
        />
      ))}
      {view === "operations" && (
        <OperationsV2
          ru={ru}
          filters={filters}
          onFilters={setFilters}
          filtersOpen={filtersOpen}
          accounts={editors.allAccounts.data ?? all.data?.items ?? []}
          categories={categories}
          currency={currency}
          timezone={workspace?.timezone}
          onEdit={setEditor}
          onDelete={editors.setDeleting}
        />
      )}
      {view === "categories" && (
        <>
          <SegmentedControl
            ariaLabel={ru ? "Тип" : "Type"}
            value={categoryType}
            onChange={setCategoryType}
            options={[{ value: "expense", label: ru ? "Расходы" : "Expenses" }, { value: "income", label: ru ? "Доходы" : "Income" }]}
          />
          <Card>
            {categories.filter((category) => category.type === categoryType).map((category) => (
              <div key={category.id} className={styles.line}>
                <div className="min-w-0 flex-1">
                  <Row avatar={<IconAvatar icon={category.iconPresentation} label={category.name} size="md" />} title={category.name} />
                </div>
                <CardActionsMenu label={`${ru ? "Действия" : "Actions for"} ${category.name}`} triggerClassName="nx-more">
                  <CardMenuAction label={ru ? "Изменить" : "Edit"} icon={<Pencil size={16} />} onClick={() => setEditor({ kind: "category", item: category })} />
                  {!category.isSystem && <CardMenuAction danger label={ru ? "Удалить" : "Delete"} icon={<Trash2 size={16} />} onClick={() => editors.setDeleting({ kind: "category", item: category })} />}
                </CardActionsMenu>
              </div>
            ))}
          </Card>
        </>
      )}
      <Modal open={recording} onClose={() => setRecording(false)} title={ru ? "Записать деньги" : "Record money"}>
        {([
          [ru ? "Доход" : "Income", <ArrowDownLeft key="i" size={18} />, styles.in, { kind: "transaction", type: "income" }],
          [ru ? "Расход" : "Expense", <ArrowUpRight key="e" size={18} />, styles.out, { kind: "transaction", type: "expense" }],
          [ru ? "Перевод между счетами" : "Transfer between accounts", <ArrowLeftRight key="t" size={18} />, styles.plain, { kind: "transfer" }],
        ] as const).map(([label, icon, tone, target]) => (
          <div key={label} className={styles.line}>
            <button type="button" className={styles.tap} onClick={() => record(target)}>
              <Row avatar={<span className={`${styles.icon} ${tone}`}>{icon}</span>} title={label} />
            </button>
          </div>
        ))}
      </Modal>
      {editors.dialogs}
    </div>
  );
}
