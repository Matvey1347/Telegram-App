"use client";

import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { iconsApi, type Icon, type ResolvedEmoji } from "@/lib/api";
import { iconToResolvedEmoji } from "@/lib/resolved-emoji";
import { type EmojiIcon } from "@/lib/emoji-icons";
import { type IconUploadPreview } from "./icon-image-upload-panel";
import { RECENT_LIMIT, stripExtension } from "./icon-picker-utils";
import { type RecentIcon, type RecentSavedIcon, type RecentStandardIcon } from "./icon-picker-browser";

type Options = {
  onChange: (iconId: string | null, icon?: ResolvedEmoji | null) => void;
  onPendingChange?: (pending: boolean) => void;
  setOptimisticIcon: Dispatch<SetStateAction<Icon | null>>;
  setRecentIcons: Dispatch<SetStateAction<RecentIcon[]>>;
  setOpen: (open: boolean) => void;
  setSearch: Dispatch<SetStateAction<string>>;
  setUpload: Dispatch<SetStateAction<IconUploadPreview | null>>;
  setUploadName: Dispatch<SetStateAction<string>>;
  setSaveReusableOpen: Dispatch<SetStateAction<boolean>>;
  setTab: (tab: "upload") => void;
};

export function useIconPickerMutations({
  onChange, onPendingChange, setOptimisticIcon, setRecentIcons, setOpen,
  setSearch, setUpload, setUploadName, setSaveReusableOpen, setTab,
}: Options) {
  const qc = useQueryClient();
  // Only the last choice counts: an answer to an earlier one must neither replace it nor end its wait.
  const lastChoice = useRef(0);
  const reportPending = useRef<(() => void) | null>(null);
  const start = () => {
    reportPending.current = () => onPendingChange?.(false);
    onPendingChange?.(true);
    return ++lastChoice.current;
  };
  const finish = useCallback(() => {
    reportPending.current?.();
    reportPending.current = null;
  }, []);
  /** Drops the choice that is still being saved: the user took a ready icon or none, or the form closed. */
  const dropPending = useCallback(() => {
    lastChoice.current += 1;
    finish();
  }, [finish]);
  useEffect(() => dropPending, [dropPending]);

  const createEmojiMutation = useMutation({
    onMutate: start,
    mutationFn: async (payload: EmojiIcon) => ({
      icon: await iconsApi.createEmoji({
        name: payload.name,
        emoji: payload.emoji,
      }),
      payload,
    }),
    onSuccess: ({ icon, payload }, _, choice) => {
      if (choice !== lastChoice.current) return;
      const recentItem: RecentStandardIcon = {
        kind: "standard",
        name: payload.name,
        emoji: payload.emoji,
        category: payload.category,
        keywords: payload.keywords,
      };
      qc.setQueryData(["icon", icon.id], icon);
      setOptimisticIcon(icon);
      onChange(icon.id, iconToResolvedEmoji(icon));
      finish();
      setRecentIcons((prev) =>
        [
          recentItem,
          ...prev.filter(
            (item) =>
              !(item.kind === "standard" && item.emoji === payload.emoji),
          ),
        ].slice(0, RECENT_LIMIT),
      );
      setOpen(false);
      setSearch("");
      qc.invalidateQueries({ queryKey: ["icons"] });
    },
    onError: (_error, _, choice) => { if (choice === lastChoice.current) setOptimisticIcon(null); },
    onSettled: (_data, _error, _, choice) => {
      if (choice === lastChoice.current) finish();
    },
  });

  const createCustomMutation = useMutation({
    onMutate: start,
    mutationFn: iconsApi.createCustom,
    onSuccess: (icon, _, choice) => {
      if (choice !== lastChoice.current) return;
      const recentItem: RecentSavedIcon = {
        kind: "saved",
        icon: {
          id: icon.id,
          type: icon.type,
          name: icon.name,
          emoji: icon.emoji,
          imageUrl: icon.imageUrl,
        },
      };
      qc.setQueryData(["icon", icon.id], icon);
      setOptimisticIcon(icon);
      onChange(icon.id, iconToResolvedEmoji(icon));
      finish();
      setRecentIcons((prev) =>
        [
          recentItem,
          ...prev.filter(
            (item) => !(item.kind === "saved" && item.icon.id === icon.id),
          ),
        ].slice(0, RECENT_LIMIT),
      );
      setOpen(false);
      setUpload(null);
      setUploadName("");
      setSaveReusableOpen(false);
      setSearch("");
      qc.invalidateQueries({ queryKey: ["icons"] });
    },
    onSettled: (_data, _error, _, choice) => {
      if (choice === lastChoice.current) finish();
    },
  });

  const createTemporaryImageMutation = useMutation({
    onMutate: start,
    mutationFn: iconsApi.createTemporaryImage,
    onSuccess: (icon, _, choice) => {
      if (choice !== lastChoice.current) return;
      qc.setQueryData(["icon", icon.id], icon);
      setOptimisticIcon(icon);
      onChange(icon.id, iconToResolvedEmoji(icon));
      finish();
      setOpen(false);
      setUpload(null);
      setUploadName("");
      setSaveReusableOpen(false);
      setSearch("");
    },
    onSettled: (_data, _error, _, choice) => {
      if (choice === lastChoice.current) finish();
    },
  });

  const { mutate: uploadFile, isPending: isUploading } = useMutation({
    mutationFn: iconsApi.upload,
    onSuccess: (result, file) => {
      setUpload({
        imageUrl: result.imageUrl,
        fileName: stripExtension(file.name || "icon"),
      });
      setUploadName("");
      setSaveReusableOpen(false);
      setTab("upload");
    },
  });

  return { createEmojiMutation, createCustomMutation, createTemporaryImageMutation, uploadFile, isUploading, dropPending };
}
