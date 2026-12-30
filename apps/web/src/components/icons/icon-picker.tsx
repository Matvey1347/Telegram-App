"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LoaderCircle, Plus, Search, Upload } from "lucide-react";
import { iconsApi, type Icon, type ResolvedEmoji } from "@/lib/api";
import { iconToResolvedEmoji } from "@/lib/resolved-emoji";
import type { EmojiIcon } from "@/lib/emoji-icons";
import { Button, Input } from "@/components/ui/primitives";
import { FieldLabelScope } from "@/components/ui/field-frame";
import { IconAvatar } from "./icon-avatar";
import { useIconPickerMutations } from "./use-icon-picker-mutations";
import { type IconPickerAnchor, useIconPickerPosition } from "./use-icon-picker-position";
import { useDismissiblePopover } from "@/hooks/use-dismissible-popover";
import {
  clipboardImageFile,
  IconImageUploadPanel,
  type IconUploadPreview,
} from "./icon-image-upload-panel";
import { uiCopy, type UiLocale } from "@/lib/ui-i18n";
import {
  RECENT_KEY,
  RECENT_LIMIT,
  loadRecentIcons,
  selectableSavedIcon,
} from "./icon-picker-utils";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { IconPickerResults } from "./icon-picker-results";
import {
  type RecentIcon,
  type RecentSavedIcon,
  type RecentStandardIcon,
} from "./icon-picker-browser";

type IconPickerProps = {
  iconId?: string | null;
  icon?: Icon | ResolvedEmoji | null;
  onChange: (iconId: string | null, icon?: ResolvedEmoji | null) => void;
  onEmojiChange?: (emoji: string | null) => void;
  buttonLabel?: string;
  iconOnly?: boolean;
  ariaLabel?: string;
  className?: string;
  iconClassName?: string;
  avatarFallbackLabel?: string;
  transparentAvatarFallback?: boolean;
  compact?: boolean;
  bare?: boolean;
  disabled?: boolean;
  allowImages?: boolean;
  onPendingChange?: (pending: boolean) => void;
  uiLocale?: UiLocale;
  defaultOpen?: boolean;
  anchor?: IconPickerAnchor;
  onOpenChange?: (open: boolean) => void;
  onDismiss?: () => void;
  triggerContent?: ReactNode;
  removeLabel?: string | null;
  extraTab?: { label: string; render: (search: string, close: () => void) => ReactNode };
};
const tabOrder = ["icons", "upload"] as const;
type Tab = (typeof tabOrder)[number] | "extra";

export function IconPicker({
  iconId,
  icon,
  onChange,
  onEmojiChange,
  buttonLabel,
  iconOnly = false,
  ariaLabel,
  className = "",
  iconClassName = "",
  avatarFallbackLabel,
  transparentAvatarFallback = false,
  compact = false,
  bare = false,
  disabled = false,
  allowImages = true,
  onPendingChange,
  uiLocale,
  anchor, defaultOpen = false, onOpenChange, onDismiss, triggerContent, removeLabel, extraTab,
}: IconPickerProps) {
  const i18n = useOptionalI18n();
  const effectiveUiLocale = uiLocale ?? i18n?.locale;
  const ui = uiCopy(effectiveUiLocale);
  const resolvedButtonLabel = buttonLabel ?? ui.addIcon;
  const qc = useQueryClient();
  const startsOpen = defaultOpen || Boolean(anchor);
  const [open, setIsOpen] = useState(startsOpen);
  const setOpen = useCallback((next: boolean) => {
    setIsOpen(next);
    onOpenChange?.(next);
  }, [onOpenChange]);
  const [tab, setTab] = useState<Tab>("icons");
  const [search, setSearch] = useState("");
  const [upload, setUpload] = useState<IconUploadPreview | null>(null);
  const [uploadName, setUploadName] = useState("");
  const [saveReusableOpen, setSaveReusableOpen] = useState(false);
  const [recentIcons, setRecentIcons] = useState<RecentIcon[]>(() =>
    loadRecentIcons(),
  );
  const [standardIconsReady, setStandardIconsReady] = useState(false);
  const [optimisticIcon, setOptimisticIcon] = useState<Icon | null>(null);
  const previousIconIdRef = useRef(iconId);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const { data: selectedIcon } = useQuery({
    queryKey: ["icon", iconId],
    queryFn: () => iconsApi.get(iconId as string),
    enabled: Boolean(iconId) && !icon && !optimisticIcon,
  });

  const iconsQuery = useQuery({
    queryKey: ["icons", search],
    queryFn: () => iconsApi.list(search || undefined),
    enabled: open && tab === "icons",
  });

  const customIcons = useMemo(
    () =>
      (iconsQuery.data ?? []).filter((icon) =>
        selectableSavedIcon(icon, allowImages),
      ),
    [allowImages, iconsQuery.data],
  );

  const { createEmojiMutation, createCustomMutation, createTemporaryImageMutation, uploadFile, isUploading, dropPending } = useIconPickerMutations({
    onChange, onPendingChange, setOptimisticIcon, setRecentIcons, setOpen,
    setSearch, setUpload, setUploadName, setSaveReusableOpen, setTab,
  });

  const currentIcon =
    iconToResolvedEmoji(optimisticIcon) ??
    iconToResolvedEmoji(icon) ??
    (iconId ? iconToResolvedEmoji(selectedIcon) : null);

  useEffect(() => {
    if (previousIconIdRef.current !== iconId) {
      previousIconIdRef.current = iconId;
      // External changes (new post, another post, inherited group icon)
      // replace any optimistic selection from the previous editor state.
      setOptimisticIcon(null);
    }
  }, [iconId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    localStorage.setItem(
      RECENT_KEY,
      JSON.stringify(recentIcons.slice(0, RECENT_LIMIT)),
    );
  }, [recentIcons]);

  useEffect(() => {
    if (!open || tab !== "icons") return;

    const timeout = window.setTimeout(() => setStandardIconsReady(true), 0);
    return () => window.clearTimeout(timeout);
  }, [open, tab]);

  const dismiss = useCallback(() => { setOpen(false); onDismiss?.(); }, [onDismiss, setOpen]);
  const placement = useIconPickerPosition(open, triggerRef, anchor);
  useDismissiblePopover({
    open,
    triggerRef,
    contentRef: panelRef,
    onDismiss: dismiss,
    restoreFocus: anchor ? () => anchor.element?.focus({ preventScroll: true }) : undefined,
  });

  const handleFile = useCallback(
    (file?: File) => {
      if (!allowImages) return;
      if (!file) return;
      if (!file.type.startsWith("image/")) return;
      setUpload(null);
      setTab("upload");
      uploadFile(file);
    },
    [allowImages, uploadFile],
  );

  useEffect(() => {
    if (!open || tab !== "upload") return;

    const onPaste = (event: ClipboardEvent) => {
      const file = clipboardImageFile(event.clipboardData);
      if (file) {
        event.preventDefault();
        handleFile(file);
      }
    };

    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [handleFile, open, tab]);

  const uploadDisabled =
    isUploading ||
    createCustomMutation.isPending ||
    createTemporaryImageMutation.isPending;

  const selectEmoji = (item: RecentStandardIcon | EmojiIcon) => {
    setOpen(false);
    if (onEmojiChange) {
      const recentItem: RecentStandardIcon = {
        kind: "standard",
        name: item.name,
        emoji: item.emoji,
        category: item.category,
        keywords: item.keywords,
      };
      onEmojiChange(item.emoji);
      setRecentIcons((prev) =>
        [
          recentItem,
          ...prev.filter(
            (current) =>
              !(current.kind === "standard" && current.emoji === item.emoji),
          ),
        ].slice(0, RECENT_LIMIT),
      );
      setSearch("");
      return;
    }
    setOptimisticIcon({
      id: "",
      type: "emoji",
      name: item.name,
      emoji: item.emoji,
    });
    createEmojiMutation.mutate(item);
  };

  const selectRecentSaved = (item: RecentSavedIcon) => {
    dropPending();
    setOptimisticIcon(item.icon);
    qc.setQueryData(["icon", item.icon.id], item.icon);
    onChange(item.icon.id, iconToResolvedEmoji(item.icon));
    setRecentIcons((prev) =>
      [
        item,
        ...prev.filter(
          (current) =>
            !(current.kind === "saved" && current.icon.id === item.icon.id),
        ),
      ].slice(0, RECENT_LIMIT),
    );
    setOpen(false);
  };
  const selectCustomIcon = (icon: Icon) => {
    dropPending();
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
    setRecentIcons((prev) =>
      [
        recentItem,
        ...prev.filter(
          (current) =>
            !(current.kind === "saved" && current.icon.id === icon.id),
        ),
      ].slice(0, RECENT_LIMIT),
    );
    setOptimisticIcon(icon);
    qc.setQueryData(["icon", icon.id], icon);
    onChange(icon.id, iconToResolvedEmoji(icon));
    setOpen(false);
  };

  const closePicker = () => {
    setOpen(false);
    setTab("icons");
    setSearch("");
    setUpload(null);
    setUploadName("");
    setSaveReusableOpen(false);
  };

  return (
    <>
      {!anchor && <button
        type="button"
        ref={triggerRef}
        disabled={disabled}
        aria-label={
          ariaLabel ?? (currentIcon ? ui.changeIcon : resolvedButtonLabel)
        }
        aria-expanded={open}
        onClick={() => {
          if (disabled) return;
          if (open) {
            closePicker();
            return;
          }
          setStandardIconsReady(false);
          setOpen(true);
        }}
        className={`${
          bare
            ? `inline-flex items-center justify-center text-neutral-100 hover:opacity-80 ${className}`
            : compact
              ? `flex h-10 w-10 items-center justify-center rounded-lg border border-neutral-700 bg-neutral-900 text-neutral-100 hover:bg-neutral-800 ${className}`
              : `flex items-center gap-2 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-neutral-100 hover:bg-neutral-800 ${className}`
        }${disabled ? " cursor-not-allowed opacity-50" : ""}`}
      >
        {triggerContent ?? (currentIcon ? (
          <IconAvatar
            icon={currentIcon}
            label={avatarFallbackLabel ?? currentIcon.name ?? undefined}
            transparentFallback={transparentAvatarFallback}
            size={compact ? "sm" : "xs"}
            bordered={!(compact || bare)}
            className={`${bare ? "!h-5 !w-5 !bg-transparent !border-0 !rounded-none !text-base" : ""} ${iconClassName}`}
          />
        ) : compact && buttonLabel && !iconOnly ? (
          <span
            aria-hidden="true"
            className={`text-base leading-none ${iconClassName}`}
          >
            {buttonLabel}
          </span>
        ) : (
          <Plus size={bare ? 14 : 16} />
        ))}
        {!compact && !bare && !iconOnly ? (
          <span>{currentIcon ? ui.changeIcon : resolvedButtonLabel}</span>
        ) : null}
      </button>}

      {open && placement
        ? createPortal(
            <FieldLabelScope labelled={false}><div
              ref={panelRef}
              role={anchor ? "dialog" : undefined}
              aria-label={anchor ? resolvedButtonLabel : undefined}
              style={placement.style}
              className="z-[100] flex overflow-hidden rounded-2xl border border-neutral-700 bg-neutral-900 shadow-2xl"
            >
              <div className="flex min-h-0 min-w-0 flex-1 flex-col px-3 py-3">
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-1 rounded-lg border border-neutral-800 bg-neutral-950 p-1">
                      {tabOrder
                        .filter((item) => allowImages || item !== "upload")
                        .map((item) => (
                          <button
                            key={item}
                            type="button"
                            onClick={() => {
                              if (item === "icons" && tab !== "icons")
                                setStandardIconsReady(false);
                              setTab(item);
                            }}
                            className={`rounded-md px-2.5 py-1 text-sm capitalize ${tab === item ? "bg-neutral-800 text-white" : "text-neutral-400 hover:text-white"}`}
                          >
                            {ui[item]}
                          </button>
                        ))}
                      {extraTab && <button type="button" aria-pressed={tab === "extra"} onClick={() => setTab("extra")}
                        className={`rounded-md px-2.5 py-1 text-sm ${tab === "extra" ? "bg-neutral-800 text-white" : "text-neutral-400"}`}>
                        {extraTab.label}
                      </button>}
                    </div>
                    {removeLabel !== null && <button
                      type="button"
                      onClick={() => {
                        dropPending();
                        setOptimisticIcon(null);
                        if (onEmojiChange) {
                          onEmojiChange(null);
                        } else {
                          onChange(null, null);
                        }
                        closePicker();
                      }}
                      className="mr-1 text-sm text-neutral-400 hover:text-white"
                    >
                      {removeLabel ?? ui.remove}
                    </button>}
                  </div>

                  <div className="mb-1.5 flex items-center gap-2">
                    {tab !== "upload" ? (
                      <div className="relative min-w-0 flex-1">
                        <Search
                          size={16}
                          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500"
                        />
                        <Input
                          value={search}
                          autoFocus={startsOpen}
                          onChange={(e) => setSearch(e.target.value)}
                          aria-label={ui.searchIcon}
                          placeholder={ui.searchIcon}
                          className="pl-9 py-2"
                        />
                      </div>
                    ) : (
                      <>
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            handleFile(e.target.files?.[0]);
                            e.target.value = "";
                          }}
                        />
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={isUploading}
                          onClick={() => fileInputRef.current?.click()}
                          className="w-full justify-center"
                        >
                          <span className="flex items-center gap-2">
                            {isUploading ? (
                              <LoaderCircle
                                size={14}
                                className="animate-spin"
                              />
                            ) : (
                              <Upload size={14} />
                            )}
                            {ui.upload}
                          </span>
                        </Button>
                      </>
                    )}
                  </div>
                </div>

                {tab === "icons" ? (
                  <IconPickerResults
                    ui={ui}
                    locale={effectiveUiLocale}
                    search={search}
                    allowImages={allowImages}
                    customIcons={customIcons}
                    loadingCustomIcons={iconsQuery.isLoading}
                    recentIcons={recentIcons}
                    standardIconsReady={standardIconsReady}
                    selectEmoji={selectEmoji}
                    selectRecentSaved={selectRecentSaved}
                    selectCustomIcon={selectCustomIcon}
                  />
                ) : null}

                {tab === "extra" && extraTab?.render(search.trim().toLowerCase(), closePicker)}
                {tab === "upload" ? (
                  <IconImageUploadPanel
                    copy={ui}
                    upload={upload}
                    uploadName={uploadName}
                    uploading={isUploading}
                    disabled={uploadDisabled}
                    saveReusableOpen={saveReusableOpen}
                    onChooseFile={() => fileInputRef.current?.click()}
                    onFile={handleFile}
                    onUploadName={setUploadName}
                    onBeginSaveReusable={(name) => {
                      setUploadName(name);
                      setSaveReusableOpen(true);
                    }}
                    onUseOnce={(item) =>
                      createTemporaryImageMutation.mutate({
                        imageUrl: item.imageUrl,
                        fileName: item.fileName,
                      })
                    }
                    onSaveReusable={(item, name) =>
                      createCustomMutation.mutate({
                        name,
                        imageUrl: item.imageUrl,
                      })
                    }
                    onBack={() => {
                      if (saveReusableOpen) {
                        setSaveReusableOpen(false);
                        setUploadName("");
                      } else {
                        setUpload(null);
                      }
                    }}
                  />
                ) : null}
              </div>
            </div></FieldLabelScope>,
            placement.host,
          )
        : null}
    </>
  );
}
