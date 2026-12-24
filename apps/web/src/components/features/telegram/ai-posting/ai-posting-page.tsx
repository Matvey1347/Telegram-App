"use client";

import { useEffect, useState } from "react";
import { ErrorState, Card } from "@/components/ui/primitives";
import { useAppearance } from "@/providers/appearance-provider";
import { AiPostingChannelAnalysis } from "./ai-posting-channel-analysis";
import { AiPostingReviewQueue } from "./ai-posting-review-queue";
import { AiPostingAutopilot } from "./ai-posting-autopilot";
import {
  AiPostingSettingsTabs,
  type AiPostingSettingsTab,
} from "./ai-posting-settings-tabs";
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
} from "./ai-posting-sections";
import { useAiPostingPage, type AiPostingPageProps, type Config } from "./use-ai-posting-page";
import { AiPostingV2 } from "./v2/ai-posting-v2";

export { isAiPostingConfigDirty } from "./use-ai-posting-page";

export function AiPostingPage(props: AiPostingPageProps) {
  const { appearance } = useAppearance();
  return appearance.design === "v2" ? <AiPostingV2 {...props} /> : <ClassicAiPostingPage {...props} />;
}

function ClassicAiPostingPage(props: AiPostingPageProps) {
  const { viewNavigation, channelId, captionLengthMax, messageLengthMax } = props;
  const model = useAiPostingPage(props);
  const { settings, channelTitle, settingsReady, patch } = model;
  const [settingsTab, setSettingsTab] = useState<AiPostingSettingsTab>("autopilot");
  useEffect(() => {
    const syncTabFromUrl = () => {
      const requested = new URLSearchParams(window.location.search).get(
        "aiPostingTab",
      );
      if (
        ["idea", "writing", "images", "autopilot", "transfer"].includes(
          requested ?? "",
        )
      ) {
        setSettingsTab(requested as AiPostingSettingsTab);
      } else {
        setSettingsTab("autopilot");
      }
    };
    syncTabFromUrl();
    window.addEventListener("popstate", syncTabFromUrl);
    return () => window.removeEventListener("popstate", syncTabFromUrl);
  }, []);
  const changeSettingsTab = (tab: AiPostingSettingsTab) => {
    const url = new URL(window.location.href);
    url.searchParams.set("aiPostingTab", tab);
    window.history.pushState(window.history.state, "", url);
    setSettingsTab(tab);
  };
  const settingsTabHref = (tab: AiPostingSettingsTab) => {
    if (typeof window === "undefined") return `?aiPostingTab=${tab}`;
    const url = new URL(window.location.href);
    url.searchParams.set("aiPostingTab", tab);
    return `${url.pathname}${url.search}${url.hash}`;
  };
  const section = "space-y-4 bg-neutral-900/60";
  return (
    <div className="@container min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-3 @min-[54rem]:flex-nowrap @min-[54rem]:[&>[role=tablist]]:shrink-0">
        {viewNavigation}
        {settings.data && <AiPostingSettingsTabs
          value={settingsTab}
          onChange={changeSettingsTab}
          hrefForTab={settingsTabHref}
        />}
        {settings.data && <AiPostingChannelAnalysis key={channelId} channelId={channelId}
          version={settings.data.configurationVersion} dirty={!settingsReady}
          onUse={(configuration) => {
            patch(configuration as Partial<Config>);
            changeSettingsTab("writing");
          }}
        />}
      </div>
      {settings.isLoading ? (
        <Card className={section + " text-sm text-neutral-400"}>
          Загружаем настройки…
        </Card>
      ) : settings.isError ? (
        <ErrorState text="Не удалось загрузить настройки." onRetry={() => void settings.refetch()} />
      ) : (
        <>
          <AiPostingReviewQueue
            channelId={channelId}
            channelTitle={channelTitle}
            active={settings.data?.mode === "REVIEW"}
          />
          <div className="grid min-w-0 grid-cols-1 gap-4 @min-[58rem]:grid-cols-[minmax(0,390px)_minmax(0,1fr)]">
            <section aria-label="Тестовые публикации" className="min-w-0">
              <AiPostingTestSection model={model} channelId={channelId}
                captionLengthMax={captionLengthMax} messageLengthMax={messageLengthMax} />
            </section>
            <section
              className="min-w-0 space-y-3"
              aria-label="Настройки AI Posting"
            >
              <div hidden={settingsTab !== "idea"}>
                <AiPostingIdeaSection model={model} />
              </div>
              <div hidden={settingsTab !== "writing"}>
                <AiPostingWritingSection model={model} />
              </div>
              <div hidden={settingsTab !== "images"} className="space-y-3">
                <AiPostingMediaSection model={model} channelId={channelId} />
              </div>
              {settingsTab === "autopilot" ? (
                <>
                  <AiPostingViaBotToggle model={model} />
                  <AiPostingAutopilot key={channelId} channelId={channelId} />
                </>
              ) : null}
              <div hidden={settingsTab !== "transfer"}>
                <AiPostingTransferSection model={model} channelId={channelId} />
              </div>
              {settingsTab !== "transfer" ? (
                <div className="flex justify-end border-t border-neutral-800 pt-3">
                  <AiPostingSaveButton model={model} />
                </div>
              ) : null}
              <AiPostingSaveError model={model} />
            </section>
          </div>
        </>
      )}
      <AiPostingEndingModals model={model} />
    </div>
  );
}
