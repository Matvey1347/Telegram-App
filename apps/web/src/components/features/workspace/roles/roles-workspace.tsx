"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  FeatureDefinition,
  WorkspaceRoleContract,
} from "@telegram-system/shared";
import {
  CalendarClock,
  Copy,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import { ActionMenu, ActionMenuItem } from "@/components/ui/action-menu";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { QueryContentState } from "@/components/ui/query-content-state";
import {
  Button,
  Card,
  ConfirmDeleteModal,
  EmptyState,
  LoadingState,
  Modal,
  PageHeader,
} from "@/components/ui/primitives";
import { workspaceMembersApi } from "@/lib/api";
import { workspaceKeys } from "@/lib/query-keys";
import {
  workspaceRolesApi,
  type WorkspaceRoleInput,
} from "@/lib/features/workspace/workspace-roles-api";
import { useWorkspaceText } from "../use-workspace-text";
import { RoleEditor } from "./role-editor";
import { permissionIsEnabled } from "./role-copy";

type AssignableMember = Awaited<
  ReturnType<typeof workspaceMembersApi.select>
>[number];

function RoleCapabilityBadges({
  role,
  features,
}: {
  role: WorkspaceRoleContract;
  features: readonly FeatureDefinition[];
}) {
  const { text } = useWorkspaceText();
  const configured = new Set(role.permissionKeys);
  const enabled = features.flatMap((feature) =>
    feature.permissions.filter(
      (permission) =>
        role.systemKey === "OWNER" ||
        permissionIsEnabled(role.mode, configured, permission.id),
    ),
  );
  const badges = [
    {
      label: text("common.roles.badge.full"),
      visible:
        role.systemKey === "OWNER" ||
        role.summaries.some((summary) => summary.level === "manage"),
      Icon: ShieldCheck,
      tone: "text-blue-300",
    },
    {
      label: text("common.roles.badge.edit"),
      visible: enabled.some((item) =>
        ["editOwn", "editAny"].includes(item.capability),
      ),
      Icon: Pencil,
      tone: "text-emerald-300",
    },
    {
      label: text("common.roles.badge.delete"),
      visible: enabled.some((item) =>
        ["deleteOwn", "deleteAny", "delete"].includes(item.capability),
      ),
      Icon: Trash2,
      tone: "text-rose-300",
    },
    {
      label: text("common.roles.badge.schedule"),
      visible: enabled.some((item) => item.capability === "schedule"),
      Icon: CalendarClock,
      tone: "text-amber-300",
    },
  ].filter((badge) => badge.visible);

  if (!badges.length) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-1.5" aria-label={text("common.roles.capabilities")}>
      {badges.map(({ label, Icon, tone }) => (
        <span
          key={label}
          title={label}
          className={`inline-flex h-7 w-7 items-center justify-center rounded-md border border-neutral-800 bg-neutral-950 ${tone}`}
        >
          <Icon size={14} aria-hidden="true" />
          <span className="sr-only">{label}</span>
        </span>
      ))}
    </div>
  );
}

/** The number stays highlighted wherever the language puts it. */
function Counted({ template, count }: { template: string; count: number }) {
  const [before, after] = template.split("{n}");
  return (
    <span>
      {before}
      <strong className="text-neutral-200">{count}</strong>
      {after}
    </span>
  );
}

export function RolesWorkspace() {
  const qc = useQueryClient();
  const { text, roleName, roleAbout } = useWorkspaceText();
  const [assigning, setAssigning] = useState<WorkspaceRoleContract | null>(
    null,
  );
  const roles = useQuery({
    queryKey: workspaceKeys.roles(),
    queryFn: workspaceRolesApi.list,
  });
  const registry = useQuery({
    queryKey: workspaceKeys.roleRegistry(),
    queryFn: workspaceRolesApi.registry,
  });
  const members = useQuery({
    queryKey: workspaceKeys.membersSelect(),
    queryFn: workspaceMembersApi.select,
    enabled: Boolean(assigning),
  });
  const [editing, setEditing] = useState<WorkspaceRoleContract | "new" | null>(
    null,
  );
  const [deleting, setDeleting] = useState<WorkspaceRoleContract | null>(null);
  const [memberIds, setMemberIds] = useState<Set<string>>(new Set());

  const refresh = async () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: workspaceKeys.roles() }),
      qc.invalidateQueries({ queryKey: workspaceKeys.members() }),
      qc.invalidateQueries({ queryKey: workspaceKeys.membersSelect() }),
      qc.invalidateQueries({ queryKey: ["auth", "me"] }),
    ]);
  const save = useMutation({
    mutationFn: ({
      role,
      input,
    }: {
      role?: WorkspaceRoleContract;
      input: WorkspaceRoleInput;
    }) =>
      role
        ? workspaceRolesApi.update(role.id, input)
        : workspaceRolesApi.create(input),
    onSuccess: async () => {
      setEditing(null);
      await refresh();
    },
  });
  const copy = useMutation({
    mutationFn: workspaceRolesApi.copy,
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: workspaceRolesApi.remove,
    onSuccess: async () => {
      setDeleting(null);
      await refresh();
    },
  });
  const assign = useMutation({
    mutationFn: ({ roleId, ids }: { roleId: string; ids: string[] }) =>
      workspaceRolesApi.assignMembers(roleId, ids),
    onSuccess: async () => {
      setAssigning(null);
      await refresh();
    },
  });
  const featureCount = registry.data?.features.length ?? 0;
  const canManageRoles = registry.data?.access?.isOwner ?? false;
  const currentMembers = members.data as AssignableMember[] | undefined;
  const assignedCount = useMemo(() => memberIds.size, [memberIds]);

  const openAssignments = (role: WorkspaceRoleContract) => {
    setAssigning(role);
    setMemberIds(new Set());
  };

  return (
    <>
      <PageHeader
        title={text("common.roles.title")}
        subtitle={text("common.roles.subtitle")}
        action={
          canManageRoles ? (
            <Button onClick={() => setEditing("new")}>
              <Plus size={16} />
              {text("common.roles.create")}
            </Button>
          ) : undefined
        }
      />
      {roles.isLoading || registry.isLoading ? (
        <LoadingState text={text("common.roles.loading")} />
      ) : null}
      {roles.error || registry.error ? (
        <Card className="border-red-900 text-red-300">
          {text("common.roles.loadFailed")}
        </Card>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {roles.data?.map((role) => {
          const visible = role.summaries.filter(
            (item) => item.level !== "none",
          );
          return (
            <Card key={role.id} className="relative flex flex-col p-4">
              <div className="flex items-start gap-3">
                {role.iconPresentation ? (
                  <IconAvatar
                    icon={role.iconPresentation}
                    label={roleName(role.name)}
                    size="md"
                    className="!h-10 !w-10 rounded-lg bg-neutral-950"
                  />
                ) : role.emoji ? (
                  <span
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-neutral-700 bg-neutral-950 text-xl"
                    aria-hidden="true"
                  >
                    {role.emoji}
                  </span>
                ) : (
                  <IconAvatar
                    label={role.name}
                    size="md"
                    className="!h-10 !w-10 rounded-lg bg-neutral-950"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate font-semibold text-white">
                      {roleName(role.name)}
                    </h2>
                    {role.systemKey === "OWNER" ? (
                      <span className="rounded-full bg-blue-950 px-2 py-1 text-xs text-blue-300">
                        {text("common.roles.protected")}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 line-clamp-1 text-xs text-neutral-400">
                    {roleAbout(role.name, role.description ?? "") || text("common.roles.noDescription")}
                  </p>
                </div>
                {canManageRoles && role.systemKey !== "OWNER" ? (
                  <ActionMenu label={text("common.roles.actions", { name: roleName(role.name) })}>
                    <ActionMenuItem
                      icon={<Users size={15} />}
                      onClick={() => openAssignments(role)}
                    >
                      {text("common.roles.assign")}
                    </ActionMenuItem>
                    <ActionMenuItem
                      icon={<Copy size={15} />}
                      onClick={() => copy.mutate(role.id)}
                      disabled={copy.isPending}
                    >
                      {text("common.roles.copy")}
                    </ActionMenuItem>
                    <ActionMenuItem
                      icon={<Pencil size={15} />}
                      onClick={() => setEditing(role)}
                    >
                      {text("common.roles.edit")}
                    </ActionMenuItem>
                    <ActionMenuItem
                      danger
                      icon={<Trash2 size={15} />}
                      onClick={() => setDeleting(role)}
                    >
                      {text("common.roles.delete")}
                    </ActionMenuItem>
                  </ActionMenu>
                ) : null}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-neutral-800 pt-3 text-xs">
                <span className="flex items-center gap-1.5 text-neutral-400">
                  <Users size={13} />
                  <Counted template={text("common.roles.membersCount", { count: "{n}" })} count={role.membersCount} />
                </span>
                <span className="flex items-center gap-1.5 text-neutral-400">
                  <ShieldCheck size={13} />
                  <Counted template={text("common.roles.featuresCount", { count: "{n}" })} count={role.systemKey === "OWNER" ? featureCount : visible.length} />
                </span>
              </div>
              <RoleCapabilityBadges
                role={role}
                features={registry.data?.features ?? []}
              />
            </Card>
          );
        })}
      </div>
      {!roles.isLoading && !roles.data?.length ? (
        <EmptyState text={text("common.roles.empty")} />
      ) : null}

      <RoleEditor
        open={editing !== null}
        role={editing === "new" ? null : editing}
        features={registry.data?.features ?? []}
        saving={save.isPending}
        onClose={() => setEditing(null)}
        onSave={(input) =>
          save.mutate({
            role: editing && editing !== "new" ? editing : undefined,
            input,
          })
        }
      />
      <Modal
        open={!!assigning}
        onClose={() => setAssigning(null)}
        loading={assign.isPending}
        footer={
          <div className="flex items-center justify-between">
            <span className="text-xs text-neutral-400">{text("common.roles.selected", { count: assignedCount })}</span>
            <Button
              loading={assign.isPending}
              disabled={!assigning || assignedCount === 0}
              onClick={() =>
                assigning &&
                assign.mutate({ roleId: assigning.id, ids: [...memberIds] })
              }
            >
              {text("common.roles.assignSelected")}
            </Button>
          </div>
        }
        title={text("common.roles.assignTitle", { name: roleName(assigning?.name ?? "") })}
        size="sm"
      >
        <QueryContentState
          isLoading={members.isLoading}
          isError={members.isError}
          isEmpty={!currentMembers?.length}
          emptyText={text("common.roles.noMembers")}
          errorText={text("common.roles.membersFailed")}
          onRetry={() => void members.refetch()}
        >
          <div className="space-y-2">
            {currentMembers?.map((member) => (
              <label
                key={member.id}
                className="flex cursor-pointer items-center gap-3 rounded-lg border border-neutral-800 p-3 hover:bg-neutral-900"
              >
                <input
                  type="checkbox"
                  checked={memberIds.has(member.id)}
                  onChange={(event) =>
                    setMemberIds((current) => {
                      const next = new Set(current);
                      if (event.target.checked) next.add(member.id);
                      else next.delete(member.id);
                      return next;
                    })
                  }
                />
                <IconAvatar
                  icon={member.avatarPresentation}
                  label={member.user.name}
                  size="sm"
                  className="!h-9 !w-9 shrink-0 rounded-lg bg-neutral-950"
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm text-white">
                    {member.user.name}
                  </span>
                  <span className="block truncate text-xs text-neutral-500">
                    {member.user.email}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </QueryContentState>
        <p className="mt-3 text-xs text-neutral-500">
          {text("common.roles.assignHint")}
        </p>
      </Modal>
      <ConfirmDeleteModal
        open={!!deleting}
        onClose={() => setDeleting(null)}
        autoCloseOnConfirm={false}
        pending={remove.isPending}
        onConfirm={() =>
          deleting ? remove.mutateAsync(deleting.id) : Promise.resolve()
        }
        entityName={deleting?.name}
      />
    </>
  );
}
