"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import type { WorkspaceRoleContract } from "@telegram-system/shared";
import type {
  TelegramUserAccount,
  WorkspaceMember,
  WorkspaceRole,
} from "@/lib/api";
import { IconPicker } from "@/components/icons/icon-picker";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  Button,
  CustomSelect,
  FormField,
  Input,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspaceText } from "./use-workspace-text";

export type MemberFormValues = {
  email: string;
  name?: string;
  password?: string;
  roleDefinitionId: string;
  avatarIconId?: string | null;
  telegramUsername?: string | null;
  telegramUserAccountIds: string[];
};

export function WorkspaceMemberModal({
  open,
  mode,
  member,
  onClose,
  onSubmit,
  currentRole,
  telegramAccounts,
  accountOwnerById,
  roles,
  rolesLoading,
  rolesError,
  loading = false,
}: {
  open: boolean;
  mode: "create" | "edit";
  member?: WorkspaceMember | null;
  onClose: () => void;
  onSubmit: (values: MemberFormValues) => void;
  currentRole: WorkspaceRole;
  telegramAccounts: TelegramUserAccount[];
  accountOwnerById: Map<string, WorkspaceMember>;
  roles: WorkspaceRoleContract[];
  rolesLoading: boolean;
  rolesError: boolean;
  loading?: boolean;
}) {
  const formId = useId();
  const { text, roleName } = useWorkspaceText();
  const [iconPending, setIconPending] = useState(false);
  const [identityMode, setIdentityMode] = useState<"username" | "account">(
    "username",
  );
  const allowedRoles = useMemo(
    () =>
      roles
        .filter((role) => currentRole === "owner" || role.systemKey !== "OWNER")
        .sort((left, right) =>
          left.systemKey === "OWNER"
            ? 1
            : right.systemKey === "OWNER"
              ? -1
              : left.name.localeCompare(right.name),
        ),
    [currentRole, roles],
  );
  const initialAssignedIds = useMemo(
    () =>
      member?.assignedTelegramUserAccounts?.map((account) => account.id) ?? [],
    [member],
  );
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<MemberFormValues>({
    defaultValues: {
      email: "",
      name: "",
      password: "",
      roleDefinitionId: allowedRoles[0]?.id ?? "",
      avatarIconId: null,
      telegramUsername: "",
      telegramUserAccountIds: [],
    },
  });

  useEffect(() => {
    if (!open) return;
    reset({
      email: mode === "create" ? "" : (member?.user.email ?? ""),
      name: mode === "create" ? "" : (member?.user.name ?? ""),
      password: "",
      roleDefinitionId:
        mode === "create"
          ? (allowedRoles[0]?.id ?? "")
          : (member?.roleDefinition?.id ??
            allowedRoles.find(
              (role) => member?.role === "owner" && role.systemKey === "OWNER",
            )?.id ??
            ""),
      avatarIconId: member?.avatarIconId ?? null,
      telegramUsername: member?.telegramUsername ?? "",
      telegramUserAccountIds: initialAssignedIds,
    });
    setIdentityMode(initialAssignedIds.length ? "account" : "username");
  }, [allowedRoles, initialAssignedIds, member, mode, open, reset]);

  const selectedAccountId = (watch("telegramUserAccountIds") ?? [])[0] ?? "";
  const availableTelegramAccounts = useMemo(
    () =>
      telegramAccounts.filter((account) => {
        const owner = accountOwnerById.get(account.id);
        return !owner || owner.id === member?.id;
      }),
    [accountOwnerById, member?.id, telegramAccounts],
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      loading={loading}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={onClose}>
            {text("common.memberForm.cancel")}
          </Button>
          <Button type="submit" form={formId} loading={loading} disabled={!watch("roleDefinitionId") || iconPending}>
            {text(mode === "create" ? "common.memberForm.submitAdd" : "common.memberForm.submitSave")}
          </Button>
        </div>
      }
      title={
        mode === "create"
          ? text("common.members.add")
          : text("common.memberForm.editTitle", { name: member?.user.name ?? "" })
      }
    >
      <form
        id={formId}
        className="space-y-5"
        onSubmit={handleSubmit((values) => onSubmit(values))}
      >
        <FormField label={text("common.memberForm.avatar")}>
          <IconPicker
            iconId={watch("avatarIconId") ?? null}
            icon={member?.avatarPresentation}
            onChange={(avatarIconId) =>
              setValue("avatarIconId", avatarIconId, { shouldDirty: true })
            }
            onPendingChange={setIconPending}
            buttonLabel={text("common.members.uploadAvatar")}
          />
        </FormField>

        <section className="space-y-3">
          {mode === "create" ? (
            <>
              <FormField
                label={text("common.memberForm.email")}
                required
                error={errors.email ? text("common.memberForm.required") : undefined}
              >
                <Input {...register("email", { required: true })} />
              </FormField>
              <FormField label={text("common.memberForm.name")}>
                <Input {...register("name")} />
              </FormField>
              <FormField label={text("common.memberForm.passwordLabel")}>
                <Input
                  type="password"
                  autoComplete="new-password"
                  {...register("password")}
                />
                <p className="mt-2 text-xs text-neutral-500">
                  {text("common.memberForm.passwordHint")}
                </p>
              </FormField>
            </>
          ) : null}
          <FormField label={text("common.memberForm.role")} required>
            <CustomSelect
              value={watch("roleDefinitionId")}
              onChange={(roleDefinitionId) =>
                setValue("roleDefinitionId", roleDefinitionId, {
                  shouldDirty: true,
                })
              }
              disabled={rolesLoading || !allowedRoles.length}
              placeholder={text(rolesLoading ? "common.memberForm.loadingRoles" : "common.memberForm.selectRole")}
              options={allowedRoles.map((role) => ({
                value: role.id,
                label: roleName(role.name),
                iconPresentation: role.iconPresentation ?? undefined,
                iconEmoji: role.emoji ?? undefined,
                iconFallback: roleName(role.name),
              }))}
            />
            {rolesError ? (
              <p className="mt-2 text-xs text-red-300">
                {text("common.memberForm.rolesFailed")}
              </p>
            ) : !rolesLoading && !allowedRoles.length ? (
              <p className="mt-2 text-xs text-neutral-500">
                {text("common.memberForm.noRoles")}
              </p>
            ) : null}
          </FormField>
        </section>

        <section
          className="space-y-3 border-t border-neutral-800 pt-4"
          aria-labelledby="telegram-identity-heading"
        >
          <div className="flex min-h-7 flex-wrap items-center gap-2">
            <p
              id="telegram-identity-heading"
              className="text-sm font-medium text-white"
            >
              {text("common.memberForm.identity")}
            </p>
            <SegmentedControl
              value={identityMode}
              ariaLabel={text("common.memberForm.identity")}
              onChange={(nextMode) => {
                setIdentityMode(nextMode);
                if (nextMode === "username") {
                  setValue("telegramUserAccountIds", [], { shouldDirty: true });
                } else {
                  setValue("telegramUsername", "", { shouldDirty: true });
                }
              }}
              options={[
                { value: "username", label: text("common.memberForm.username") },
                { value: "account", label: text("common.memberForm.connected") },
              ]}
            />
          </div>
          {identityMode === "username" ? (
            <FormField label={text("common.memberForm.usernameLabel")}>
              <Input
                autoComplete="off"
                placeholder="@username"
                {...register("telegramUsername")}
              />
              <p className="mt-2 text-xs text-neutral-500">
                {text("common.memberForm.usernameHint")}
              </p>
            </FormField>
          ) : (
            <FormField label={text("common.memberForm.account")}>
              <CustomSelect
                value={selectedAccountId}
                onChange={(accountId) =>
                  setValue(
                    "telegramUserAccountIds",
                    accountId ? [accountId] : [],
                    { shouldDirty: true },
                  )
                }
                placeholder={text("common.memberForm.selectAccount")}
                disabled={!availableTelegramAccounts.length}
                options={availableTelegramAccounts.map((account) => {
                  const title =
                    [account.firstName, account.lastName]
                      .filter(Boolean)
                      .join(" ") || account.label;
                  return {
                    value: account.id,
                    label: title,
                    meta: account.username
                      ? `@${account.username.replace(/^@/, "")}`
                      : account.status,
                    iconUrl: account.photoUrl ?? undefined,
                    iconFallback: title,
                  };
                })}
              />
              {!availableTelegramAccounts.length ? (
                <p className="mt-2 text-xs text-neutral-500">
                  {text("common.memberForm.noAccounts")}
                </p>
              ) : null}
            </FormField>
          )}
        </section>

      </form>
    </Modal>
  );
}
