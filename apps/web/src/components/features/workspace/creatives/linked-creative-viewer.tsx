"use client";

import { useQuery } from "@tanstack/react-query";
import { useState, useSyncExternalStore } from "react";
import { Button, Modal } from "@/components/ui/primitives";
import { TelegramPostPreview } from "@/components/features/telegram/telegram/telegram-post-preview";
import { parseCreativeLinkHash } from "@/lib/features/workspace/creative-link";
import { workspaceCreativesApi } from "@/lib/features/workspace/workspace-creatives-api";
import { workspaceCreativeKeys } from "@/lib/query-keys";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";
import { useI18n } from "@/providers/i18n-provider";
import { CreativeMedia } from "./creative-media";
import { creativeLabels } from "./creative-labels";

function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

export function LinkedCreativeViewer() {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash, () => "");
  const workspace = useAppShellWorkspace();
  const linked = parseCreativeLinkHash(hash);
  if (!linked || !workspace) return null;
  return <LinkedCreativeDialog key={JSON.stringify([linked.workspaceId, linked.id])} linked={linked} workspace={workspace} />;
}

function LinkedCreativeDialog({ linked, workspace }: {
  linked: { id: string; workspaceId: string };
  workspace: NonNullable<ReturnType<typeof useAppShellWorkspace>>;
}) {
  const { locale } = useI18n();
  const labels = creativeLabels(locale);
  const [switching, setSwitching] = useState(false);
  const [switchFailed, setSwitchFailed] = useState(false);
  const matchesWorkspace = workspace.workspaceId === linked.workspaceId;
  const detail = useQuery({
    queryKey: workspaceCreativeKeys.detail(linked.workspaceId, linked.id),
    queryFn: ({ signal }) => workspaceCreativesApi.get(linked.workspaceId, linked.id, signal),
    enabled: matchesWorkspace,
    retry: false,
  });
  const close = () => {
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    window.dispatchEvent(new Event("hashchange"));
  };
  const openWorkspace = async () => {
    setSwitching(true);
    setSwitchFailed(false);
    try { await workspace.onSwitchWorkspace(linked.workspaceId); }
    catch { setSwitchFailed(true); }
    finally { setSwitching(false); }
  };
  const entry = detail.data;
  return (
    <Modal open title={entry?.title ?? (locale === "ru" ? "Креатив" : "Creative")} size="xl" onClose={close} loading={switching}>
      {!matchesWorkspace ? <div className="space-y-3">
        <p>{labels.differentWorkspace}</p>
        {workspace.availableWorkspaces.some(({ id }) => id === linked.workspaceId) ?
          <Button type="button" loading={switching} onClick={() => void openWorkspace()}>{labels.switchWorkspace}</Button> : null}
        {switchFailed ? <p role="alert">{labels.switchError}</p> : null}
      </div> : detail.isPending ? <p role="status">{labels.loading}</p> : detail.isError ?
        <p role="alert">{labels.loadError}</p> : entry ? <div className="space-y-3">
          {entry.post ? <TelegramPostPreview channelTitle={entry.title} {...entry.post} compact /> :
            entry.text ? <p className="whitespace-pre-wrap break-words">{entry.text}</p> : null}
          {entry.attachment ? <CreativeMedia workspaceId={linked.workspaceId} id={entry.id} attachment={entry.attachment} labels={labels} /> : null}
          {entry.comments.length ? <ol>{entry.comments.map((comment) => <li key={comment.id}>{comment.text}</li>)}</ol> : null}
        </div> : null}
    </Modal>
  );
}
