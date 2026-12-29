"use client";

import { CalendarDays, Upload } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import type { TelegramChannelSelectOption } from "@/lib/api-types/telegram/telegram-channels";
import { Button, CustomSelect, PageHeader } from "@/components/ui/primitives";
import { useAppearance } from "@/providers/appearance-provider";
import { useI18n } from "@/providers/i18n-provider";
import { telegramAiPostingKeys, telegramPostKeys } from "@/lib/query-keys";
import { ManagedPostsImportModal } from "./managed-posts-import-modal";
import { PostGroupsImportModal } from "./post-groups-import-modal";
import { ChannelReimportDeleteModal } from "./channel-reimport-delete-modal";
import type { ChannelImportMode } from "./channel-import-navigation";
import { usePostsAccess } from "./use-posts-access";
import { UnifiedImportModal } from "./unified-import-modal";
import { RescheduleChannelPostsButton } from "./reschedule-channel-posts-button";

export function TelegramPostsHeaderWorkflows({
  channel,
  channels,
  importMode,
  importTranslationsReady,
  onChannelChange,
  onImportModeChange,
}: {
  channel?: TelegramChannelSelectOption;
  channels: TelegramChannelSelectOption[];
  importMode: ChannelImportMode | null;
  importTranslationsReady: boolean;
  onChannelChange: (channelId: string) => void;
  onImportModeChange: (mode: ChannelImportMode | null) => void;
}) {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();
  const access = usePostsAccess();
  const activeChannel = channel;
  // The new design keeps only the channel choice in the header.
  const v2 = useAppearance().appearance.design === "v2";

  return (
    <>
      <PageHeader
        title={t("telegram.posts.title")}
        subtitle={v2 ? undefined : t("telegram.posts.subtitle")}
        action={
          channels.length > 0 ? (
            <div className="flex w-full flex-wrap justify-end gap-2 sm:min-w-[min(100%,28rem)] sm:flex-nowrap">
              {activeChannel ? (
                <>
                  <div className="min-w-[260px] flex-1 sm:min-w-[160px] [&>div>button]:h-[42px] [&>div>button]:min-h-0">
                    <CustomSelect
                      uiLocale={locale}
                      frameLabel={t("moneyForm.channel")}
                      value={activeChannel.id}
                      onChange={onChannelChange}
                      options={channels.map((item) => ({
                        value: item.id,
                        label: item.title,
                        iconUrl: item.photoUrl || undefined,
                        iconFallback: item.title,
                      }))}
                    />
                  </div>
                  {v2 || !access.create ? null : <>
                    <Button
                      type="button"
                      variant="secondary"
                      className="h-[42px] shrink-0"
                      onClick={() => onImportModeChange("unified")}
                    >
                      <Upload size={17} /> {t("common.import")}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="h-[42px] shrink-0"
                      onClick={() => onImportModeChange("calendar")}
                    >
                      <CalendarDays size={17} /> {t("telegram.posts.tabs.calendar")}
                    </Button>
                  </>}
                </>
              ) : null}
            </div>
          ) : undefined
        }
      />
      {activeChannel && !v2 && access.schedule ? (
        <div className="mb-5 flex justify-end">
          <RescheduleChannelPostsButton
            channelId={activeChannel.id}
            channelTitle={activeChannel.title}
          />
        </div>
      ) : null}

      {activeChannel && importTranslationsReady ? (
        <UnifiedImportModal
          open={importMode === "unified"}
          channelId={activeChannel.id}
          channelTitle={activeChannel.title}
          channelPhotoUrl={activeChannel.photoUrl}
          channelTelegramChatId={activeChannel.telegramChatId}
          captionLengthMax={
            activeChannel.publishingCapabilities.captionLengthMax
          }
          messageLengthMax={
            activeChannel.publishingCapabilities.messageLengthMax
          }
          onClose={() => onImportModeChange(null)}
          onApplied={async () => {
            await Promise.all([
              queryClient.invalidateQueries({
                queryKey: telegramPostKeys.managedLists(activeChannel.id),
              }),
              queryClient.invalidateQueries({
                queryKey: telegramAiPostingKeys.settings(activeChannel.id),
              }),
            ]);
          }}
        />
      ) : null}
      {activeChannel && importTranslationsReady ? (
        <ManagedPostsImportModal
          open={importMode === "posts"}
          onClose={() => onImportModeChange(null)}
          channelId={activeChannel.id}
          channelTitle={activeChannel.title}
          channelPhotoUrl={activeChannel.photoUrl}
          channelTelegramChatId={activeChannel.telegramChatId}
          captionLengthMax={
            activeChannel.publishingCapabilities.captionLengthMax
          }
          messageLengthMax={
            activeChannel.publishingCapabilities.messageLengthMax
          }
          mode="posts"
          onModeChange={onImportModeChange}
        />
      ) : null}
      {activeChannel && importTranslationsReady ? (
        <PostGroupsImportModal
          open={importMode === "groups"}
          channelId={activeChannel.id}
          onClose={() => onImportModeChange(null)}
          mode="groups"
          onModeChange={onImportModeChange}
          onImported={async () => {
            await queryClient.invalidateQueries({
              queryKey: telegramPostKeys.postGroups(activeChannel.id),
            });
          }}
        />
      ) : null}
      {activeChannel && importTranslationsReady ? (
        <ChannelReimportDeleteModal
          open={importMode === "reimport"}
          channelId={activeChannel.id}
          mode="reimport"
          onModeChange={onImportModeChange}
          onClose={() => onImportModeChange(null)}
        />
      ) : null}
    </>
  );
}
