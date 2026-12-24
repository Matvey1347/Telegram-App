"use client";

import { Pencil, RotateCcw, Save } from "lucide-react";
import { Button, Card, CustomSelect, FormField, Modal, Textarea, ToggleRow } from "@/components/ui/primitives";
import { DateInput } from "@/components/ui/date-inputs";
import { telegramChannelsApi } from "@/lib/api";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { RenderedPreviewText } from "@/components/features/telegram/telegram/telegram-post-preview-content";
import { TelegramCustomEmojiPacksModal } from "../telegram/telegram-custom-emoji-packs-modal";
import { EditableTelegramPreviewText } from "../telegram/telegram-post-preview";
import { AiPostingSphereWeights } from "./ai-posting-sphere-weights";
import { AiPostingTaxonomyEditor } from "./ai-posting-taxonomy-editor";
import { AiPostingImagesSection } from "./ai-posting-images-section";
import { AiPostingSettingsTransfer } from "./ai-posting-settings-transfer";
import { AiPostingTestConsole } from "./ai-posting-test-console";
import { aiPostingPreferenceIcons } from "./ai-posting-entity-icons";
import { storedChannelEnding } from "./channel-ending-signature";
import { DEFAULT_AI_POSTING_LENGTHS } from "./ai-posting-content-model";
import { aiPostingSettingsKey, type AiPostingPageModel, type Config } from "./use-ai-posting-page";

export function AiPostingIdeaSection({ model }: { model: AiPostingPageModel }) {
  const { settings, config, effectiveConfig, patch } = model;
  const section = "space-y-4 bg-neutral-900/60";
  return (
    <Card className={section}>
      <h2 className="text-lg font-semibold">Идея канала</h2>
      <p className="text-sm text-neutral-400">
        Определите аудиторию и ценность канала. Язык задаёт язык
        публикаций.
      </p>
      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-3">
        <FormField label="Для кого этот канал">
          <Textarea
            value={config.audience}
            onChange={(e) => patch({ audience: e.target.value })}
            rows={3}
            placeholder="Кому адресованы публикации и что важно этой аудитории"
          />
        </FormField>
        <FormField label="Что я хочу дать аудитории">
          <Textarea
            value={config.topic}
            onChange={(e) => patch({ topic: e.target.value })}
            rows={3}
            placeholder="Какую пользу, знания или эмоции должны получать читатели"
          />
        </FormField>
      </div>
      <FormField label="Язык">
        <CustomSelect
          value={config.language}
          onChange={(language) => patch({ language })}
          placeholder="Автоопределение из канала"
          options={[
            {
              value: "",
              label: `Автоопределение · ${({ ru: "🇷🇺 Русский", en: "🇬🇧 English", uk: "🇺🇦 Українська", de: "🇩🇪 Deutsch", es: "🇪🇸 Español" } as Record<string, string>)[settings.data?.detectedLanguage ?? ""] || "выберите язык вручную"}`,
            },
            { value: "ru", label: "Русский", iconEmoji: "🇷🇺" },
            { value: "en", label: "English", iconEmoji: "🇬🇧" },
            { value: "uk", label: "Українська", iconEmoji: "🇺🇦" },
            { value: "de", label: "Deutsch", iconEmoji: "🇩🇪" },
            { value: "es", label: "Español", iconEmoji: "🇪🇸" },
          ]}
        />
      </FormField>
      <AiPostingTaxonomyEditor
        spheres={config.spheres ?? []}
        rubrics={config.rubrics ?? []}
        lengths={
          config.lengths?.length
            ? config.lengths
            : DEFAULT_AI_POSTING_LENGTHS
        }
        mediaPreferences={effectiveConfig.mediaPreferences ?? []}
        iconPresentations={
          settings.data?.mediaPreferenceIcons ?? {}
        }
        onSpheres={(spheres) => patch({ spheres })}
        onRubrics={(rubrics) => patch({ rubrics })}
        onLengths={(lengths) => patch({ lengths })}
      />
      <AiPostingSphereWeights spheres={config.spheres ?? []} weights={config.sphereWeights ?? {}}
        onChange={(sphereWeights) => patch({ sphereWeights })} />
    </Card>
  );
}

export function AiPostingWritingSection({ model }: { model: AiPostingPageModel }) {
  const { settings, channelTitle, cachedChannelPhotoUrl, config, baseEnding, effectiveEnding, endingPreview, endingEmoji, setEndingEditorOpen, setEndingDraft, patch } = model;
  const section = "space-y-4 bg-neutral-900/60";
  return (
    <Card className={section}>
      <h2 className="text-lg font-semibold">Как писать</h2>
      <FormField label="Редакционный стиль канала">
        <Textarea value={config.style ?? ""} rows={4} maxLength={1200}
          onChange={(event) => patch({ style: event.currentTarget.value })} />
      </FormField>
      <FormField label="Использование истории публикаций">
        <CustomSelect
          value={config.historyMode}
          onChange={(historyMode) => patch({ historyMode })}
          options={[
            { value: "all", label: "Вся история" },
            { value: "since", label: "С выбранной даты" },
            { value: "none", label: "Не использовать" },
          ]}
        />
      </FormField>
      {config.historyMode === "since" && (
        <FormField label="Начальная дата">
          <DateInput
            type="date"
            value={config.historyFrom}
            onChange={(e) => patch({ historyFrom: e.target.value })}
          />
        </FormField>
      )}
      <ToggleRow
        checked={config.variedLength}
        onChange={(variedLength) => patch({ variedLength })}
        label="Автоопределять длину публикации"
      />
      <FormField label="Эмодзи в публикациях">
        <CustomSelect
          value={config.emojiPolicy}
          onChange={(emojiPolicy) =>
            patch({
              emojiPolicy: emojiPolicy as Config["emojiPolicy"],
            })
          }
          options={[
            {
              value: "start",
              label: "Один уместный эмодзи в начале",
            },
            {
              value: "end",
              label: "Один эмодзи в конце текста",
            },
            {
              value: "contextual",
              label: "Уместные эмодзи в начале и по тексту",
            },
          ]}
        />
      </FormField>
      <FormField label="Постоянная концовка">
        <div className="space-y-3 rounded-lg border border-neutral-800 bg-neutral-950/70 p-3">
          <p className="text-xs text-neutral-400">
            Если пользовательская концовка пустая, публикация
            автоматически получает базовую концовку канала.
          </p>
          {effectiveEnding ? (
            <div className="overflow-hidden rounded-lg border border-[#263849] bg-[#0e1621]">
              <div className="flex items-center gap-2 border-b border-[#263849] bg-[#17212b] px-3 py-2">
                <TelegramEntityAvatar
                  imageUrl={
                    settings.data?.channel?.photoUrl ??
                    cachedChannelPhotoUrl
                  }
                  kind="channel"
                  alt={channelTitle}
                  size="xs"
                />
                <span className="truncate text-xs font-medium text-white">
                  {channelTitle}
                </span>
              </div>
              <div className="telegram-preview-wallpaper p-2.5">
                <div className="telegram-message-bubble overflow-hidden rounded-[18px] rounded-bl-[5px] bg-[#182533] px-3.5 py-3 shadow-md">
                  <RenderedPreviewText
                    text={endingPreview}
                    customEmojiPacks={endingEmoji.packs}
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-md border border-neutral-800 bg-neutral-900 px-3 py-3 text-sm text-neutral-400">
              У канала нет ссылки для базовой концовки.
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={() => {
                setEndingDraft(config.ending || baseEnding);
                setEndingEditorOpen(true);
              }}
            >
              <Pencil size={15} /> Настроить концовку
            </Button>
            {config.ending ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => patch({ ending: "" })}
              >
                <RotateCcw size={15} /> Вернуть базовую
              </Button>
            ) : null}
          </div>
        </div>
      </FormField>
      <FormField label="Хэштеги">
        <CustomSelect
          ariaLabel="Хэштеги"
          value={config.hashtags}
          onChange={(hashtags) => patch({ hashtags })}
          options={[
            { value: "disabled", label: "Отключены" },
            { value: "start", label: "В начале публикации" },
            { value: "end", label: "В конце публикации" },
            {
              value: "ending_inline",
              label: "Один хэштег рядом с концовкой",
            },
          ]}
        />
      </FormField>
    </Card>
  );
}

export function AiPostingMediaSection({ model, channelId }: { model: AiPostingPageModel; channelId: string }) {
  const { settings, cachedChannelPhotoUrl, config, effectiveConfig, patch } = model;
  return (
    <>
      <Card>
        <FormField label="Общий визуальный стиль канала">
          <Textarea value={config.visualStyle ?? ""} rows={3} maxLength={850}
            onChange={(event) => patch({ visualStyle: event.currentTarget.value })} />
        </FormField>
        <ToggleRow checked={config.visualVariety === true}
          onChange={(visualVariety) => patch({ visualVariety })}
          label="Чередовать формы изображений"
          description="Натюрморт, иллюстрация, пейзаж, визуальная метафора и репортажный кадр. Для партии эти формы задают композицию вместо привязанных к сферам медиа-предпочтений." />
      </Card>
      <AiPostingImagesSection
        key={channelId}
        channelId={channelId}
        mode={config.imageMode}
        hybridSearchPercent={effectiveConfig.hybridSearchPercent}
        imageSearchSources={effectiveConfig.imageSearchSources}
        onImageSearchSources={(imageSearchSources) => patch({ imageSearchSources })}
        onHybridSearchPercent={(hybridSearchPercent) => patch({ hybridSearchPercent })}
        preferences={effectiveConfig.mediaPreferences}
        avoidances={config.imageAvoidances ?? []}
        channelAvatarUrl={
          settings.data?.channel?.photoUrl ?? cachedChannelPhotoUrl
        }
        useChannelAvatarInMedia={config.useChannelAvatarInMedia}
        watermarkSize={config.channelAvatarWatermarkSize ?? 12}
        watermarkOpacity={config.channelAvatarWatermarkOpacity ?? 100}
        watermarkGlass={config.channelAvatarWatermarkGlass !== false}
        watermarkLook={config.channelAvatarWatermarkLook ?? "auto"}
        onWatermarkLook={(channelAvatarWatermarkLook) => patch({ channelAvatarWatermarkLook })}
        watermarkX={config.channelAvatarWatermarkX ?? 100}
        watermarkY={config.channelAvatarWatermarkY ?? 100}
        onWatermarkPosition={(x, y) => patch({
          channelAvatarWatermarkX: x,
          channelAvatarWatermarkY: y,
        })}
        onMode={(imageMode) => patch({ imageMode })}
        onPreferences={(mediaPreferences) =>
          patch({ mediaPreferences })
        }
        onAvoidances={(imageAvoidances) => patch({ imageAvoidances })}
        onUseChannelAvatarInMedia={(useChannelAvatarInMedia) =>
          patch({ useChannelAvatarInMedia })
        }
        onWatermarkSize={(channelAvatarWatermarkSize) =>
          patch({ channelAvatarWatermarkSize })
        }
        onWatermarkOpacity={(channelAvatarWatermarkOpacity) =>
          patch({ channelAvatarWatermarkOpacity })
        }
        onWatermarkGlass={(channelAvatarWatermarkGlass) =>
          patch({ channelAvatarWatermarkGlass })
        }
      />
    </>
  );
}

export function AiPostingTransferSection({ model, channelId }: { model: AiPostingPageModel; channelId: string }) {
  const { client, setConfigs, effectiveConfig } = model;
  const section = "space-y-4 bg-neutral-900/60";
  return (
    <Card className={section}>
      <AiPostingSettingsTransfer
        channelId={channelId}
        configuration={effectiveConfig}
        onImported={async () => {
          setConfigs((current) => {
            const next = { ...current };
            delete next[channelId];
            return next;
          });
          await client.invalidateQueries({
            queryKey: aiPostingSettingsKey(channelId),
          });
        }}
      />
    </Card>
  );
}

export function AiPostingTestSection({ model, channelId, captionLengthMax, messageLengthMax }: { model: AiPostingPageModel; channelId: string; captionLengthMax?: number; messageLengthMax?: number }) {
  const { settings, channelTitle, cachedChannelPhotoUrl, config, effectiveConfig, endingEmoji, patch, rememberImageRule, settingsReady } = model;
  return (
    <AiPostingTestConsole
      key={channelId}
      channelId={channelId}
      channelTitle={channelTitle}
      captionLengthMax={captionLengthMax}
      messageLengthMax={messageLengthMax}
      channelPhotoUrl={settings.data?.channel?.photoUrl ?? cachedChannelPhotoUrl}
      watermarkPreview={{
        enabled: config.useChannelAvatarInMedia,
        size: config.channelAvatarWatermarkSize ?? 12,
        opacity: config.channelAvatarWatermarkOpacity ?? 100,
        glass: config.channelAvatarWatermarkGlass !== false,
        look: config.channelAvatarWatermarkLook ?? "auto",
        x: config.channelAvatarWatermarkX ?? 100,
        y: config.channelAvatarWatermarkY ?? 100,
        onPositionChange: (x, y) => patch({
          channelAvatarWatermarkX: x,
          channelAvatarWatermarkY: y,
        }),
      }}
      customEmojiPacks={endingEmoji.packs}
      preferenceIcons={aiPostingPreferenceIcons(
        effectiveConfig.mediaPreferences,
        settings.data?.mediaPreferenceIcons,
      )}
      dailyPostCount={3}
      settingsReady={settingsReady}
      onRememberImageRule={rememberImageRule}
    />
  );
}

export function AiPostingViaBotToggle({ model }: { model: AiPostingPageModel }) {
  const { t, config, patch } = model;
  return (
    <ToggleRow
      checked={config.autopilotScheduleViaBot === true}
      onChange={(autopilotScheduleViaBot) => patch({ autopilotScheduleViaBot })}
      label={t("telegram.posts.aiPostingAutopilot.viaBot")}
      description={t("telegram.posts.aiPostingAutopilot.viaBotDescription")}
    />
  );
}

export function AiPostingSaveButton({ model }: { model: AiPostingPageModel }) {
  const { effectiveConfig, save, dirty } = model;
  return (
    <Button
      disabled={save.isPending || !dirty}
      onClick={() => save.mutate(effectiveConfig)}
    >
      <Save size={16} />
      {save.isPending ? "Сохраняем…" : "Сохранить настройки"}
    </Button>
  );
}

export function AiPostingSaveError({ model }: { model: AiPostingPageModel }) {
  const { save } = model;
  return (
    <>
      {save.isError && (
        <p role="alert" className="text-sm text-rose-300">
          {(save.error as { response?: { status?: number } })?.response?.status === 409
            ? "Настройки канала изменились. Скопируйте свои правки и обновите страницу."
            : "Не удалось сохранить настройки."}
        </p>
      )}
    </>
  );
}

export function AiPostingEndingModals({ model }: { model: AiPostingPageModel }) {
  const { baseEnding, endingEmojiPacks, endingEmoji, endingEditorOpen, setEndingEditorOpen, endingDraft, setEndingDraft, endingEmojiPacksOpen, setEndingEmojiPacksOpen, patch } = model;
  return (
    <>
      <Modal
        open={endingEditorOpen}
        onClose={() => setEndingEditorOpen(false)}
        title="Редактор концовки"
        size="xl"
        footer={
          <div className="flex flex-wrap justify-between gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setEndingEmojiPacksOpen(true)}
            >
              Управление наборами эмодзи
            </Button>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setEndingEditorOpen(false)}
              >
                Отмена
              </Button>
              <Button
                type="button"
                onClick={() => {
                  patch({
                    ending: storedChannelEnding(endingDraft, baseEnding),
                  });
                  setEndingEditorOpen(false);
                }}
              >
                Сохранить концовку
              </Button>
            </div>
          </div>
        }
      >
        <p className="mb-3 text-sm text-neutral-400">
          Форматирование, эмодзи и ссылки можно редактировать прямо в тексте.
          Очистите поле и сохраните, чтобы снова использовать базовую концовку
          канала.
        </p>
        <div className="min-h-40 rounded-lg border border-neutral-700 bg-neutral-950 p-3 [&_[role=textbox]]:min-h-32">
          <EditableTelegramPreviewText
            value={endingDraft}
            onChange={setEndingDraft}
            customEmojiPacks={endingEmoji.packs}
            ariaLabel="Текст концовки"
          />
        </div>
      </Modal>
      {endingEmojiPacksOpen && (
        <TelegramCustomEmojiPacksModal
          open
          onClose={() => setEndingEmojiPacksOpen(false)}
          packs={endingEmojiPacks.data?.packs ?? []}
          onImport={async (input) => {
            await telegramChannelsApi.importCustomEmojiPack(input);
            await endingEmojiPacks.refetch();
          }}
          onDetach={async (packId) => {
            await telegramChannelsApi.detachCustomEmojiPack(packId);
            await endingEmojiPacks.refetch();
          }}
          onRefresh={async (packId) => {
            await telegramChannelsApi.refreshCustomEmojiPack(packId);
            await endingEmojiPacks.refetch();
          }}
        />
      )}
    </>
  );
}
