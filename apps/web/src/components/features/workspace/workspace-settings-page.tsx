"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AppShell } from "@/components/layout/app-shell";
import {
  Button,
  Card,
  ConfirmDeleteModal,
  Input,
  LoadingState,
  PageHeader,
  FormField,
} from "@/components/ui/primitives";
import { TimezoneSelect } from "@/components/ui/timezone-select";
import { accountApi, authApi, workspacesApi } from "@/lib/api";
import { accountKeys, workspaceKeys } from "@/lib/query-keys";
import { WorkspaceMembersSection } from "@/components/features/workspace/workspace-members-section";

import { WorkspaceSelectorSettings } from "@/components/features/workspace/workspace-selector-settings";
import { useI18n } from "@/providers/i18n-provider";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { useWorkspaceText } from "./use-workspace-text";

import { OperationLinks } from "./operation-links";
import { useUiText } from "@/i18n/ui-text";
import { IconNameField } from "@/components/ui/v2/icon-name-field";

const IconPicker = dynamic(() =>
  import("@/components/icons/icon-picker").then((module) => module.IconPicker),
);

export function WorkspaceSettingsPage() {
  return <AppShell><WorkspaceSettings /></AppShell>;
}

function WorkspaceSettings() {
  const tx = useUiText();
  const { t } = useI18n();
  const isV2 = useIsV2();
  const { text } = useWorkspaceText();
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ["auth", "me"], queryFn: authApi.me });
  const workspaceAccess = me.data?.workspace.access;
  const legacyAdmin =
    me.data?.workspace.role === "owner" || me.data?.workspace.role === "admin";
  const isOwner =
    workspaceAccess?.isOwner ?? me.data?.workspace.role === "owner";
  const hasFeature = (featureId: string) =>
    isOwner ||
    (workspaceAccess
      ? workspaceAccess.featureIds.includes(featureId)
      : legacyAdmin);
  const canManageWorkspace = isOwner;
  const canViewMembers = hasFeature("members");
  const { data: workspaces } = useQuery({
    queryKey: workspaceKeys.workspaces(),
    queryFn: workspacesApi.list,
    enabled: canManageWorkspace,
  });
  const [workspaceName, setWorkspaceName] = useState("");
  const [workspaceTimezone, setWorkspaceTimezone] = useState("Europe/Warsaw");
  const [workspaceIconId, setWorkspaceIconId] = useState<string | null>(null);
  const [iconPending, setIconPending] = useState(false);
  const [workspaceDeleteOpen, setWorkspaceDeleteOpen] = useState(false);
  const workspaceMutation = useMutation({
    mutationFn: accountApi.updateWorkspace,
    onSuccess: async () => {
      await Promise.all([
        me.refetch(),
        qc.invalidateQueries({ queryKey: accountKeys.shell() }),
        qc.invalidateQueries({ queryKey: workspaceKeys.workspaces() }),
      ]);
    },
  });
  const deleteWorkspaceMutation = useMutation({
    mutationFn: workspacesApi.remove,
    onSuccess: async () => {
      const currentWorkspaceId = me.data?.workspace.id;
      const remainingWorkspaceId =
        workspaces?.find((workspace) => workspace.id !== currentWorkspaceId)
          ?.id ?? "";
      if (remainingWorkspaceId) {
        localStorage.setItem("selected-workspace-id", remainingWorkspaceId);
      } else {
        localStorage.removeItem("selected-workspace-id");
      }
      setWorkspaceDeleteOpen(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: workspaceKeys.workspaces() }),
        qc.invalidateQueries({ queryKey: ["auth", "me"] }),
      ]);
      if (!remainingWorkspaceId && typeof window !== "undefined") {
        window.location.reload();
      }
    },
  });

  useEffect(() => {
    if (!me.data?.workspace) return;
    // Query data hydrates editable workspace form fields.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWorkspaceName(me.data.workspace.name);
    setWorkspaceTimezone(me.data.workspace.timezone ?? "Europe/Warsaw");
    setWorkspaceIconId(me.data.workspace.avatarIcon?.id ?? null);
  }, [me.data]);

  const workspaceFields = (
    <>
      <WorkspaceSelectorSettings />
      {canManageWorkspace ? <div className="space-y-3 border-t border-neutral-800 pt-4">
        {isV2 ? <IconNameField
          label={text("common.workspace.name")}
          picker={{
            iconId: workspaceIconId,
            icon: workspaceIconId === (me.data?.workspace.avatarIcon?.id ?? null) ? me.data?.workspace.avatarPresentation : undefined,
            onChange: setWorkspaceIconId,
            onPendingChange: setIconPending,
            disabled: iconPending,
            ariaLabel: t("navigation.emoji"),
          }}
          input={{ value: workspaceName, required: true, onChange: (event) => setWorkspaceName(event.target.value) }}
        /> : <div className="grid gap-3 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-end">
          <div>
            <label className="mb-1 block text-sm text-neutral-300">
              {t("navigation.emoji")}
            </label>
            <IconPicker
              iconId={workspaceIconId}
              icon={workspaceIconId === (me.data?.workspace.avatarIcon?.id ?? null)
                ? me.data?.workspace.avatarPresentation
                : undefined}
              onChange={setWorkspaceIconId}
              compact
              iconOnly
              ariaLabel={t("navigation.emoji")}
              className="!h-10 !min-w-10 !rounded-lg !border-neutral-700 !bg-neutral-950 px-2 text-lg"
              iconClassName="!h-8 !w-8 !rounded-md !border-0 !bg-transparent"
            />
          </div>
          <div className="min-w-0 flex-1">
            <FormField as="label" label={text("common.workspace.name")}>
              <Input
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
              />
            </FormField>
          </div>
        </div>}
        <FormField label={text("common.workspace.timezone")}>
          <TimezoneSelect
            value={workspaceTimezone}
            onChange={setWorkspaceTimezone}
          />
        </FormField>
        <div className="flex justify-end gap-3">
          <div className="flex items-center gap-2">
            <Button
              variant="danger"
              onClick={() => setWorkspaceDeleteOpen(true)}
              disabled={deleteWorkspaceMutation.isPending}
            >
              {text("common.workspace.delete")}
            </Button>
            <Button
              onClick={() =>
                workspaceMutation.mutate({
                  name: workspaceName.trim(),
                  timezone: workspaceTimezone.trim() || "Europe/Warsaw",
                  avatarIconId: workspaceIconId,
                })
              }
              disabled={
                !workspaceName.trim() ||
                !workspaceTimezone.trim() ||
                iconPending ||
                workspaceMutation.isPending
              }
            >
              {text("common.workspace.save")}
            </Button>
          </div>
        </div>
      </div> : null}
    </>
  );
  return (
    <>
      <PageHeader
        title={text("common.workspace.title")}
        subtitle={text("common.workspace.subtitle")}
      />
      {me.isLoading ? <LoadingState /> : null}
      {isV2 && me.data ? (
        <OperationLinks access={{
          canViewAdmin: legacyAdmin,
          effectiveFeatureIds: workspaceAccess?.featureIds,
          effectivePermissionKeys: workspaceAccess?.permissionKeys,
        }} />
      ) : null}
      <div className="space-y-4">
        <Card>
          <div className="space-y-4">
            {workspaceFields}
          </div>
        </Card>
        {canViewMembers ? (
          <section>
            <WorkspaceMembersSection embedded />
          </section>
        ) : null}
      </div>
      <ConfirmDeleteModal
        open={workspaceDeleteOpen}
        onClose={() => setWorkspaceDeleteOpen(false)}
        autoCloseOnConfirm={false}
        pending={deleteWorkspaceMutation.isPending}
        onConfirm={() => {
          if (!me.data?.workspace.id) return;
          return deleteWorkspaceMutation.mutateAsync(me.data.workspace.id);
        }}
        entityName={me.data?.workspace.name ?? "workspace"}
        label={tx("Delete workspace")}
        description={tx("This will delete your channels, transactions, accounts, categories, members, and other data in this workspace. Advertising channels, promos, and ad campaigns are kept as part of the workspace cleanup scope and will not be removed outside this workspace.")}
      />
    </>
  );
}
