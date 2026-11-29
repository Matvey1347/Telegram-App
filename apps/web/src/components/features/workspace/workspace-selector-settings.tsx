"use client";

import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Button, CustomSelect, Input, Modal } from "@/components/ui/primitives";
import { workspacesApi, type WorkspaceInfo } from "@/lib/api";
import { workspaceKeys } from "@/lib/query-keys";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";
import { useI18n } from "@/providers/i18n-provider";

export function WorkspaceSelectorSettings() {
  const { t } = useI18n();
  const workspace = useAppShellWorkspace();
  const queryClient = useQueryClient();
  const formId = useId();
  const nameId = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const mutation = useMutation({
    mutationFn: (value: string) => workspacesApi.create({ name: value }),
    onSuccess: (created) => {
      queryClient.setQueryData<WorkspaceInfo[]>(workspaceKeys.workspaces(), (current) =>
        [...(current ?? []).filter(({ id }) => id !== created.id), created],
      );
      setOpen(false);
      setName("");
      void workspace?.onSwitchWorkspace(created.id);
    },
  });
  if (!workspace) return null;

  const title = t("navigation.createWorkspace");
  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[12rem] flex-1">
          <span className="mb-1 block text-sm text-neutral-300">{t("navigation.workspace")}</span>
          <CustomSelect
            ariaLabel={t("navigation.selectWorkspace")}
            value={workspace.workspaceId}
            onChange={(id) => void workspace.onSwitchWorkspace(id)}
            placeholder={t("navigation.selectWorkspace")}
            options={workspace.availableWorkspaces.map(({ id, name, avatarPresentation }) => ({
              value: id,
              label: name,
              iconPresentation: avatarPresentation ?? undefined,
            }))}
          />
        </div>
        <Button type="button" onClick={() => setOpen(true)}>
          <Plus size={16} aria-hidden="true" /> {title}
        </Button>
      </div>
      <Modal open={open} size="sm" title={title} titleIcon={<Plus size={18} />}
        onClose={() => {
          if (mutation.isPending) return;
          setOpen(false);
          setName("");
          mutation.reset();
        }}
        footer={<Button type="submit" form={formId} disabled={!name.trim() || mutation.isPending}>
          <Plus size={16} aria-hidden="true" /> {title}
        </Button>}>
        <form id={formId} className="space-y-2" onSubmit={(event) => {
          event.preventDefault();
          if (name.trim() && !mutation.isPending) mutation.mutate(name.trim());
        }}>
          <label htmlFor={nameId} className="block text-sm text-neutral-300">{t("navigation.workspaceName")}</label>
          <Input id={nameId} value={name} onChange={(event) => setName(event.target.value)} required />
          {mutation.isError && <p role="alert" className="text-sm text-rose-400">{t("navigation.createWorkspaceError")}</p>}
        </form>
      </Modal>
    </>
  );
}
