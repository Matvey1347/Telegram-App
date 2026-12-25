"use client";

import Link from "@/components/navigation/link";
import { useMemo, useState } from "react";
import {
  Camera,
  Eye,
  EyeOff,
  Pencil,
  ShieldCheck,
  Trash2,
  UsersRound,
  WalletCards,
} from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import {
  telegramUserAccountsApi,
  memberFinanceApi,
  workspaceMembersApi,
  type WorkspaceMember,
  type WorkspaceRole,
} from "@/lib/api";
import { IconPicker } from "@/components/icons/icon-picker";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { ActionMenu, ActionMenuItem } from "@/components/ui/action-menu";
import { ConfirmActionModal } from "@/components/ui/confirm-action-modal";
import {
  ErrorState,
  Button,
  Card,
  EmptyState,
  FormError,
  LoadingState,
  PageHeader,
} from "@/components/ui/primitives";
import { workspaceRolesApi } from "@/lib/features/workspace/workspace-roles-api";
import {
  memberFinanceKeys,
  accountKeys,
  telegramAccountKeys,
  workspaceKeys,
} from "@/lib/query-keys";

import {
  WorkspaceMemberModal,
  type MemberFormValues,
} from "./workspace-member-modal";
import { useWorkspaceText } from "./use-workspace-text";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { WorkspaceMemberFinance } from "./workspace-member-finance";

const ROLE_KEYS = {
  owner: "common.role.owner",
  admin: "common.role.admin",
  MEDIA_BUYER: "common.role.mediaBuyer",
  member: "common.role.member",
} as const;

function RoleBadge({ member }: { member: WorkspaceMember }) {
  const { text, roleName } = useWorkspaceText();
  const role = member.role;
  const definition = member.roleDefinition;
  const label = definition ? roleName(definition.name, definition.systemKey) : text(ROLE_KEYS[role]);
  const tone =
    role === "owner"
      ? "border-amber-400/20 bg-amber-500/15 text-amber-200"
      : role === "admin"
        ? "border-sky-400/20 bg-sky-500/15 text-sky-200"
        : role === "MEDIA_BUYER"
          ? "border-emerald-400/20 bg-emerald-500/15 text-emerald-200"
          : "border-neutral-700 bg-neutral-800 text-neutral-200";
  return (
    <span
      className={`inline-flex max-w-full shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${tone}`}
      title={label}
    >
      {definition?.iconPresentation ? (
        <IconAvatar
          icon={definition.iconPresentation}
          label={definition.name}
          size="xs"
          bordered={false}
          className="!h-3.5 !w-3.5 !bg-transparent text-xs"
        />
      ) : role === "owner" ? (
        <ShieldCheck size={12} />
      ) : null}
      <span className="truncate">{label}</span>
    </span>
  );
}

function apiErrorMessage(error: unknown, fallback: string) {
  const response = error as {
    response?: { data?: { message?: string } };
  };
  return response.response?.data?.message || fallback;
}

export function WorkspaceMembersSection({
  embedded = false,
}: {
  embedded?: boolean;
}) {
  const qc = useQueryClient();
  const { text } = useWorkspaceText();
  const { workspace } = useAuth();
  const displayCurrency = useFinanceValuationCurrency();
  const currentRole = workspace?.role;
  const canManageRoles = currentRole === "owner" ||
    workspace?.access?.permissionKeys.includes("members.assignRoles");
  const canAdd = currentRole === "owner" || currentRole === "admin";
  const [open, setOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<WorkspaceMember | null>(
    null,
  );
  const [tempPassword, setTempPassword] = useState<string>("");
  const [error, setError] = useState("");
  const t = useOptionalI18n()?.t;
  const [memberToRemove, setMemberToRemove] = useState<WorkspaceMember | null>(null);
  const [pickedTab, setMemberTab] = useState<"investors" | "others">();
  const {
    data,
    isLoading,
    error: membersError,
  } = useQuery({
    queryKey: workspaceKeys.members(),
    queryFn: workspaceMembersApi.list,
  });
  const { data: telegramAccounts } = useQuery({
    queryKey: ["telegram-user-accounts"],
    queryFn: telegramUserAccountsApi.list,
    enabled: open || Boolean(editingMember),
  });
  const roles = useQuery({
    queryKey: workspaceKeys.roles(),
    queryFn: workspaceRolesApi.list,
    enabled: canAdd && (open || Boolean(editingMember)),
  });
  const memberFinance = useQuery({
    queryKey: memberFinanceKeys.summaries(displayCurrency),
    queryFn: () => memberFinanceApi.summaries(displayCurrency),
  });
  const financeByMember = useMemo(
    () =>
      new Map((memberFinance.data ?? []).map((item) => [item.memberId, item])),
    [memberFinance.data],
  );
  const investorMembers = useMemo(
    () =>
      (data ?? []).filter(
        (member) =>
          !member.isHidden &&
          (financeByMember.get(member.id)?.investments.total ?? 0) > 0,
      ),
    [data, financeByMember],
  );
  const otherMembers = useMemo(
    () =>
      (data ?? []).filter(
        (member) =>
          member.isHidden ||
          (financeByMember.get(member.id)?.investments.total ?? 0) <= 0,
      ),
    [data, financeByMember],
  );
  // Until a tab is picked, the page never opens on an empty one.
  const memberTab =
    pickedTab ?? (memberFinance.isLoading || investorMembers.length ? "investors" : "others");
  const visibleMembers =
    memberTab === "investors" ? investorMembers : otherMembers;
  const totalVisibleInvested = useMemo(
    () =>
      (data ?? []).reduce((sum, member) => {
        if (member.isHidden) return sum;
        return sum + (financeByMember.get(member.id)?.investments.total ?? 0);
      }, 0),
    [data, financeByMember],
  );

  const ownersCount = useMemo(
    () => (data || []).filter((member) => member.role === "owner").length,
    [data],
  );

  const accountOwnerById = useMemo(() => {
    const map = new Map<string, WorkspaceMember>();
    for (const member of data || []) {
      for (const account of member.assignedTelegramUserAccounts || []) {
        map.set(account.id, member);
      }
    }
    return map;
  }, [data]);

  const createMutation = useMutation({
    mutationFn: (payload: MemberFormValues) =>
      workspaceMembersApi.create(payload),
    onSuccess: (res: WorkspaceMember & { temporaryPassword?: string }) => {
      setError("");
      qc.invalidateQueries({ queryKey: workspaceKeys.members() });
      qc.invalidateQueries({ queryKey: telegramAccountKeys.accounts() });
      qc.invalidateQueries({ queryKey: accountKeys.shell() });
      qc.invalidateQueries({ queryKey: workspaceKeys.roles() });
      setOpen(false);
      setTempPassword(res?.temporaryPassword || "");
    },
    onError: (error: unknown) =>
      setError(apiErrorMessage(error, text("common.members.addFailed"))),
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: {
        role?: WorkspaceRole;
        roleDefinitionId?: string;
        isHidden?: boolean;
        avatarIconId?: string | null;
        telegramUsername?: string | null;
        telegramUserAccountIds?: string[];
      };
    }) => workspaceMembersApi.update(id, payload),
    onSuccess: () => {
      setError("");
      qc.invalidateQueries({ queryKey: workspaceKeys.members() });
      qc.invalidateQueries({ queryKey: telegramAccountKeys.accounts() });
      qc.invalidateQueries({ queryKey: accountKeys.shell() });
      qc.invalidateQueries({ queryKey: workspaceKeys.roles() });
      setEditingMember(null);
    },
    onError: (error: unknown) =>
      setError(apiErrorMessage(error, text("common.members.updateFailed"))),
  });

  const removeMutation = useMutation({
    mutationFn: (id: string) => workspaceMembersApi.remove(id),
    onSuccess: () => {
      setError("");
      qc.invalidateQueries({ queryKey: workspaceKeys.members() });
      qc.invalidateQueries({ queryKey: telegramAccountKeys.accounts() });
      qc.invalidateQueries({ queryKey: workspaceKeys.roles() });
    },
    onError: (error: unknown) =>
      setError(apiErrorMessage(error, text("common.members.removeFailed"))),
  });

  const canRemove = (member: WorkspaceMember) => {
    if (currentRole === "owner") {
      if (member.role === "owner" && ownersCount <= 1) return false;
      if (member.isCurrentUser && member.role === "owner" && ownersCount <= 1)
        return false;
      return true;
    }
    if (currentRole === "admin") return member.role === "member";
    return false;
  };

  return (
    <>
      {embedded ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-white">
              {text("common.members.title")}
            </h2>
            <p className="text-xs text-neutral-400">
              {text("common.members.subtitle")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canManageRoles && (
              <Link href="/roles" className="inline-flex items-center gap-2 rounded-lg bg-neutral-700 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-600">
                <ShieldCheck size={16} aria-hidden /> {text("common.members.configureRoles")}
              </Link>
            )}
            {canAdd && <Button onClick={() => setOpen(true)}>{text("common.members.add")}</Button>}
          </div>
        </div>
      ) : (
        <PageHeader
          title={text("common.members.pageTitle", { name: workspace?.name || "Workspace" })}
          subtitle={text("common.members.pageSubtitle")}
          action={
            canAdd ? (
              <Button onClick={() => setOpen(true)}>{text("common.members.add")}</Button>
            ) : null
          }
        />
      )}

      {tempPassword ? (
        <div
          role="status"
          className="mb-4 rounded border border-amber-500/40 bg-amber-500/10 p-3 text-amber-200"
        >
          <p className="font-medium">{text("common.members.password")}</p>
          <p className="mt-1 text-sm">
            {text("common.members.passwordOnce")}{" "}
            <span className="font-mono">{tempPassword}</span>
          </p>
        </div>
      ) : null}
      <FormError message={error} />
      {isLoading ? <LoadingState /> : null}
      {memberFinance.isError ? (
        <ErrorState text={text("common.members.balancesFailed")} onRetry={() => void memberFinance.refetch()} />
      ) : null}

      <div
        className="mb-4 flex gap-2"
        role="tablist"
        aria-label={text("common.members.groups")}
      >
        <button
          type="button"
          role="tab"
          aria-selected={memberTab === "investors"}
          onClick={() => setMemberTab("investors")}
          className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${memberTab === "investors" ? "border-blue-500 bg-blue-600 text-white" : "border-neutral-800 text-neutral-300 hover:bg-neutral-900"}`}
        >
          <WalletCards size={16} /> {text("common.members.investors")}{" "}
          <span className="opacity-70">{investorMembers.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={memberTab === "others"}
          onClick={() => setMemberTab("others")}
          className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${memberTab === "others" ? "border-blue-500 bg-blue-600 text-white" : "border-neutral-800 text-neutral-300 hover:bg-neutral-900"}`}
        >
          <UsersRound size={16} /> {text("common.members.others")}{" "}
          <span className="opacity-70">{otherMembers.length}</span>
        </button>
      </div>
      <div
        className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
        role="tabpanel"
      >
        {visibleMembers.map((member: WorkspaceMember) => {
          const financeSummary = financeByMember.get(member.id);
          const totalInvested = financeSummary?.investments.total ?? 0;
          const hasInvestments = !member.isHidden && totalInvested > 0;
          const investmentSharePercent =
            totalVisibleInvested > 0
              ? (totalInvested / totalVisibleInvested) * 100
              : 0;
          const canManageMember =
            currentRole === "owner" && !member.isCurrentUser;
          const linkedAccountsCount =
            member.assignedTelegramUserAccounts?.length ?? 0;
          return (
            <Card
              key={member.id}
              className="relative w-full overflow-visible border-neutral-800 bg-neutral-900/60 !p-0"
            >
              <div className="p-4">
                <div className="flex items-start gap-2.5">
                  <div className="relative shrink-0">
                    <IconPicker
                      compact
                      iconId={member.avatarIconId ?? null}
                      icon={member.avatarPresentation}
                      onChange={(avatarIconId) =>
                        updateMutation.mutate({
                          id: member.id,
                          payload: { avatarIconId },
                        })
                      }
                      iconOnly
                      ariaLabel={text("common.members.uploadAvatar")}
                      className={`!h-10 !w-10 !overflow-hidden !rounded-lg !border-neutral-700 !bg-neutral-950 text-sm ${!member.avatarIconId ? "[&>svg]:hidden" : ""}`}
                      iconClassName="!h-full !w-full !rounded-lg !border-0 !bg-transparent !text-2xl"
                    />
                    {!member.avatarIconId ? (
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg text-base font-semibold text-neutral-300">
                        {(member.user.name?.trim()?.[0] || "?").toUpperCase()}
                      </div>
                    ) : null}
                    <span className="pointer-events-none absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-md border border-neutral-800 bg-neutral-900 text-blue-300">
                      <Camera size={11} />
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <h3 className="truncate text-base font-semibold text-white">
                        {member.user.name}
                      </h3>
                      {member.isCurrentUser ? (
                        <span className="shrink-0 rounded-full border border-blue-400/20 bg-blue-500/15 px-1.5 py-0.5 text-[11px] font-medium text-blue-200">
                          {text("common.members.you")}
                        </span>
                      ) : null}
                      <RoleBadge member={member} />
                    </div>
                    <p className="truncate text-xs text-neutral-400">
                      {member.user.email}
                    </p>
                    {member.isHidden ? (
                      <div className="mt-1 flex min-w-0 items-center gap-1.5">
                        <span className="truncate rounded-full border border-neutral-700 bg-neutral-950/70 px-2 py-0.5 text-xs text-neutral-400">
                          {text("common.members.financeHidden")}
                        </span>
                      </div>
                    ) : null}
                    {member.telegramUsername || linkedAccountsCount > 0 ? (
                      <p className="mt-1 truncate text-xs text-neutral-500">
                        {member.telegramUsername
                          ? `@${member.telegramUsername}`
                          : text("common.members.accounts", { count: linkedAccountsCount })}
                      </p>
                    ) : null}
                  </div>
                  {canManageMember ? (
                    <ActionMenu label={text("common.members.actions", { name: member.user.name })}>
                      <ActionMenuItem
                        icon={<Pencil size={15} />}
                        onClick={() => setEditingMember(member)}
                      >
                        {text("common.members.edit")}
                      </ActionMenuItem>
                      <ActionMenuItem
                        icon={
                          member.isHidden ? (
                            <Eye size={15} />
                          ) : (
                            <EyeOff size={15} />
                          )
                        }
                        onClick={() =>
                          updateMutation.mutate({
                            id: member.id,
                            payload: { isHidden: !member.isHidden },
                          })
                        }
                      >
                        {member.isHidden
                          ? text("common.members.showInFinance")
                          : text("common.members.hideFromFinance")}
                      </ActionMenuItem>
                      {canRemove(member) ? (
                        <ActionMenuItem
                          danger
                          icon={<Trash2 size={15} />}
                          onClick={() => setMemberToRemove(member)}
                        >
                          {text("common.members.remove")}
                        </ActionMenuItem>
                      ) : null}
                    </ActionMenu>
                  ) : null}
                </div>

                {hasInvestments ? (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-neutral-800 pt-2 text-xs">
                    <span className="text-neutral-500">{text("common.members.invested")}</span>
                    <span className="font-semibold tabular-nums text-neutral-100">
                      {financeSummary ? <DisplayMoneyAmount compact={false} money={financeSummary.displayMoney?.investedTotal ?? {
                        amount: String(totalInvested), currency: financeSummary.primaryCurrency,
                      }} /> : null}
                      <span className="ml-2 font-normal text-neutral-500">
                        {investmentSharePercent.toFixed(2)}%
                      </span>
                    </span>
                  </div>
                ) : null}
                <WorkspaceMemberFinance
                  member={member}
                  summary={financeSummary}
                  canManage={currentRole === "owner"}
                />
              </div>
            </Card>
          );
        })}
      </div>

      {!isLoading && !membersError && !visibleMembers.length ? (
        <EmptyState
          text={
            text(memberTab === "investors" ? "common.members.noInvestors" : "common.members.noOthers")
          }
        />
      ) : null}

      <WorkspaceMemberModal
        open={open}
        mode="create"
        loading={createMutation.isPending}
        onClose={() => setOpen(false)}
        onSubmit={(values) =>
          createMutation.mutate({
            email: values.email,
            name: values.name,
            ...(values.password?.trim() ? { password: values.password } : {}),
            roleDefinitionId: values.roleDefinitionId,
            avatarIconId: values.avatarIconId,
            telegramUsername: values.telegramUsername?.trim() || null,
            telegramUserAccountIds: values.telegramUserAccountIds,
          })
        }
        currentRole={currentRole || "member"}
        telegramAccounts={telegramAccounts ?? []}
        accountOwnerById={accountOwnerById}
        roles={roles.data ?? []}
        rolesLoading={roles.isLoading}
        rolesError={!!roles.error}
      />
      <WorkspaceMemberModal
        open={!!editingMember}
        mode="edit"
        loading={updateMutation.isPending}
        member={editingMember}
        onClose={() => setEditingMember(null)}
        onSubmit={(values) => {
          if (!editingMember) return;
          updateMutation.mutate({
            id: editingMember.id,
            payload: {
              roleDefinitionId: values.roleDefinitionId,
              avatarIconId: values.avatarIconId,
              telegramUsername: values.telegramUsername?.trim() || null,
              telegramUserAccountIds: values.telegramUserAccountIds,
            },
          });
        }}
        currentRole={currentRole || "member"}
        telegramAccounts={telegramAccounts ?? []}
        accountOwnerById={accountOwnerById}
        roles={roles.data ?? []}
        rolesLoading={roles.isLoading}
        rolesError={!!roles.error}
      />
      <ConfirmActionModal
        open={memberToRemove !== null}
        onClose={() => setMemberToRemove(null)}
        entityName={(() => {
          const name = memberToRemove?.user.name ?? memberToRemove?.user.email ?? "";
          return t?.("common.confirm.removeMember.question", { name }) ?? `remove member ${name}`.trim();
        })()}
        label={t?.("common.confirm.removeMember.label") ?? "Remove member"}
        description={t?.("common.confirm.removeMember.description") ?? "The member will lose access to this workspace."}
        onConfirm={() => removeMutation.mutateAsync(memberToRemove!.id)}
      />
    </>
  );
}
