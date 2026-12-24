"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Icon } from "@/lib/api";
import { emojiIcons, type EmojiCategory, type EmojiIcon } from "@/lib/emoji-icons";
import type { uiCopy, UiLocale } from "@/lib/ui-i18n";
import {
  isStandardRecent,
  matchesRecentSaved,
  matchesRecentStandard,
  matchesSearch,
  selectableSavedIcon,
} from "./icon-picker-utils";
import {
  IconPickerBrowser,
  type IconSection,
  type RecentIcon,
  type RecentSavedIcon,
  type RecentStandardIcon,
} from "./icon-picker-browser";

/** Result sections of an open IconPicker: search filtering, recents and section scrolling. */
export function IconPickerResults({
  ui,
  locale: effectiveUiLocale,
  search,
  allowImages,
  customIcons,
  loadingCustomIcons,
  recentIcons,
  standardIconsReady,
  selectEmoji,
  selectRecentSaved,
  selectCustomIcon,
}: {
  ui: ReturnType<typeof uiCopy>;
  locale?: UiLocale;
  search: string;
  allowImages: boolean;
  customIcons: Icon[];
  loadingCustomIcons: boolean;
  recentIcons: RecentIcon[];
  standardIconsReady: boolean;
  selectEmoji: (item: RecentStandardIcon | EmojiIcon) => void;
  selectRecentSaved: (item: RecentSavedIcon) => void;
  selectCustomIcon: (icon: Icon) => void;
}) {
  const [activeSection, setActiveSection] = useState<IconSection>("recent");
  const scrollAreaRef = useRef<HTMLDivElement | null>(null);
  const sectionRefs = useRef<
    Partial<Record<IconSection, HTMLDivElement | null>>
  >({});

  const filteredStandardIcons = useMemo(() => {
    const value = search.trim().toLowerCase();
    return emojiIcons.filter((item) =>
      matchesSearch(item, value, effectiveUiLocale),
    );
  }, [effectiveUiLocale, search]);

  const normalizedSearch = search.trim().toLowerCase();
  const isSearching = normalizedSearch.length > 0;

  const emojiByCategory = useMemo(() => {
    const value = search.trim().toLowerCase();
    const grouped: Record<EmojiCategory, EmojiIcon[]> = {
      people: [],
      nature: [],
      food: [],
      activity: [],
      travel: [],
      objects: [],
      symbols: [],
      flags: [],
    };
    for (const icon of emojiIcons) {
      if (!matchesSearch(icon, value, effectiveUiLocale)) continue;
      grouped[icon.category].push(icon);
    }
    return grouped;
  }, [effectiveUiLocale, search]);

  const standardRecent = useMemo(
    () =>
      recentIcons
        .filter(isStandardRecent)
        .filter((item) =>
          matchesRecentStandard(item, normalizedSearch, effectiveUiLocale),
        ),
    [effectiveUiLocale, normalizedSearch, recentIcons],
  );
  const savedRecent = useMemo(
    () =>
      recentIcons
        .filter((icon): icon is RecentSavedIcon => icon.kind === "saved")
        .filter((item) => selectableSavedIcon(item.icon, allowImages))
        .filter((item) => matchesRecentSaved(item, normalizedSearch)),
    [allowImages, normalizedSearch, recentIcons],
  );
  const hasRecentItems = standardRecent.length > 0 || savedRecent.length > 0;
  const totalSearchResults = filteredStandardIcons.length + customIcons.length;

  const scrollToSection = (section: IconSection) => {
    setActiveSection(section);
    sectionRefs.current[section]?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

  useEffect(() => {
    const root = scrollAreaRef.current;
    if (!root) return;

    const updateActiveSection = () => {
      const entries = (
        Object.entries(sectionRefs.current) as Array<
          [IconSection, HTMLDivElement | null]
        >
      )
        .filter(([, node]) => Boolean(node))
        .map(([section, node]) => ({
          section,
          top: Math.abs((node?.offsetTop ?? 0) - root.scrollTop - 12),
        }))
        .sort((a, b) => a.top - b.top);

      if (entries[0]) setActiveSection(entries[0].section);
    };

    updateActiveSection();
    root.addEventListener("scroll", updateActiveSection, { passive: true });
    return () => root.removeEventListener("scroll", updateActiveSection);
  }, [
    customIcons.length,
    filteredStandardIcons.length,
    savedRecent.length,
    standardIconsReady,
    standardRecent.length,
  ]);

  return (
    <IconPickerBrowser
      scrollAreaRef={scrollAreaRef}
      setSectionRef={(section, node) => {
        sectionRefs.current[section] = node;
      }}
      ui={ui}
      activeSection={activeSection}
      allowImages={allowImages}
      customIcons={customIcons}
      emojiByCategory={emojiByCategory}
      filteredStandardIcons={filteredStandardIcons}
      hasRecentItems={hasRecentItems}
      isSearching={isSearching}
      loadingCustomIcons={loadingCustomIcons}
      savedRecent={savedRecent}
      scrollToSection={scrollToSection}
      selectCustomIcon={selectCustomIcon}
      selectRecentSaved={selectRecentSaved}
      selectRecentStandard={selectEmoji}
      selectStandardIcon={selectEmoji}
      standardIconsReady={standardIconsReady}
      standardRecent={standardRecent}
      totalSearchResults={totalSearchResults}
    />
  );
}
