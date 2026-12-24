"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";
import { Button, Card, ErrorState, Modal, Skeleton } from "@/components/ui/primitives";
import { AiPostingAutopilot, useAiPostingAutopilotState } from "../ai-posting-autopilot";
import { AiPostingChannelAnalysis } from "../ai-posting-channel-analysis";
import {
  AiPostingEndingModals,
  AiPostingIdeaSection,
  AiPostingMediaSection,
  AiPostingSaveButton,
  AiPostingSaveError,
  AiPostingTestSection,
  AiPostingTransferSection,
  AiPostingViaBotToggle,
  AiPostingWritingSection,
} from "../ai-posting-sections";
import { useAiPostingPage, type AiPostingPageProps, type Config } from "../use-ai-posting-page";
import { AiPostingDraftsV2 } from "./ai-posting-drafts-v2";
import { SettingsRow } from "./settings-row";
import styles from "./ai-posting-v2.module.css";

const groups = ["idea", "writing", "images", "autopilot", "transfer"] as const;
type Group = (typeof groups)[number];
const titles: Record<Group, string> = {
  idea: "О чём канал",
  writing: "Как писать",
  images: "Картинки",
  autopilot: "Автопилот",
  transfer: "Перенос настроек",
};

function groupFromUrl(): Group | null {
  if (typeof window === "undefined") return null;
  const requested = new URLSearchParams(window.location.search).get("aiPostingTab");
  return groups.find((group) => group === requested) ?? null;
}

export function AiPostingV2(props: AiPostingPageProps) {
  const { viewNavigation, channelId, captionLengthMax, messageLengthMax } = props;
  const model = useAiPostingPage(props);
  const { settings, config, channelTitle, settingsReady, dirty, patch } = model;
  const autopilot = useAiPostingAutopilotState(channelId);
  const [group, setGroup] = useState<Group | null>(groupFromUrl);
  const [generating, setGenerating] = useState(false);
  // The open window stays in the address, as the classic tabs do.
  const openGroup = (next: Group | null) => {
    const url = new URL(window.location.href);
    if (next) url.searchParams.set("aiPostingTab", next);
    else url.searchParams.delete("aiPostingTab");
    window.history.replaceState(window.history.state, "", url);
    setGroup(next);
  };
  const summaries: Partial<Record<Group, string>> = {
    idea: config.topic || config.audience || "не заполнено",
    writing: config.style || "стиль не задан",
    images: ({ search: "Поиск", ai: "AI", hybrid: "Гибрид" } as Record<string, string>)[config.imageMode],
    autopilot: "сам пишет и ставит посты",
    transfer: "скачать, загрузить, скопировать",
  };
  const row = (id: Group) => (
    <SettingsRow key={id} title={titles[id]} summary={summaries[id]} onClick={() => openGroup(id)}
      mark={id === "autopilot" && autopilot.data ? (
        <span className={styles.pill} data-on={autopilot.data.enabled}>{autopilot.data.enabled ? "включён" : "выключен"}</span>
      ) : null}
    />
  );

  return (
    <div className={styles.page}>
      <div className={styles.head}>
        {viewNavigation}
        {settings.data && <AiPostingChannelAnalysis key={channelId} channelId={channelId}
          version={settings.data.configurationVersion} dirty={!settingsReady}
          onUse={(configuration) => {
            patch(configuration as Partial<Config>);
            openGroup("writing");
          }}
        />}
      </div>
      {settings.isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : settings.isError ? (
        <ErrorState text="Не удалось загрузить настройки." onRetry={() => void settings.refetch()} />
      ) : (
        <>
          <Button className="w-full" aria-expanded={generating} onClick={() => setGenerating((value) => !value)}>
            <Sparkles size={18} aria-hidden="true" /> Сгенерировать посты
          </Button>
          {/* Kept mounted so that a running generation is not interrupted. */}
          <section aria-label="Тестовые публикации" hidden={!generating}>
            <AiPostingTestSection model={model} channelId={channelId}
              captionLengthMax={captionLengthMax} messageLengthMax={messageLengthMax} />
          </section>
          {settings.data?.mode === "REVIEW" && <AiPostingDraftsV2 channelId={channelId} channelTitle={channelTitle} />}
          <div className={styles.group}>{row("autopilot")}</div>
          <section className={styles.block}>
            <h2>Настройки канала</h2>
            <div className={styles.group}>{(["idea", "writing", "images", "transfer"] as const).map(row)}</div>
          </section>
          {dirty && !group && (
            <Card className="flex flex-wrap items-center justify-between gap-2 p-3">
              <span className={styles.note}>Есть несохранённые изменения</span>
              <AiPostingSaveButton model={model} />
              <AiPostingSaveError model={model} />
            </Card>
          )}
          <Modal
            open={Boolean(group)}
            onClose={() => openGroup(null)}
            title={group ? titles[group] : ""}
            size="xl"
            footer={group && group !== "transfer" ? (
              <div className="flex flex-wrap items-center justify-end gap-2">
                <AiPostingSaveError model={model} />
                <AiPostingSaveButton model={model} />
              </div>
            ) : undefined}
          >
            <div className="space-y-3">
              {group === "idea" && <AiPostingIdeaSection model={model} />}
              {group === "writing" && <AiPostingWritingSection model={model} />}
              {group === "images" && <AiPostingMediaSection model={model} channelId={channelId} />}
              {group === "autopilot" && (
                <>
                  <AiPostingViaBotToggle model={model} />
                  <AiPostingAutopilot key={channelId} channelId={channelId} />
                </>
              )}
              {group === "transfer" && <AiPostingTransferSection model={model} channelId={channelId} />}
            </div>
          </Modal>
        </>
      )}
      <AiPostingEndingModals model={model} />
    </div>
  );
}
