"use client";

import {
  useCallback,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useUiText } from "@/i18n/ui-text";
import { telegramChannelsApi, type TelegramChannel } from "@/lib/api";
import { useOperationFeedback } from "@/providers/toast-provider";

export function parseTelegramChannelReferences(input: string) {
  return [
    ...new Set(
      input
        .split(/\s+/)
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ];
}

export function useTelegramChannelBatchImport({
  setChannels,
  setSelectedIds,
  onError,
}: {
  setChannels: Dispatch<SetStateAction<TelegramChannel[]>>;
  setSelectedIds: Dispatch<SetStateAction<string[]>>;
  onError: (message: string) => void;
}) {
  const [importing, setImporting] = useState(false);
  const operation = useOperationFeedback();
  const tx = useUiText();
  const importReferences = useCallback(
    async (input: string) => {
      const inputs = parseTelegramChannelReferences(input);
      if (!inputs.length) return;
      setImporting(true);
      onError("");
      let successful = 0;
      let failed = 0;
      const feedback = operation.start({
        id: `telegram-channel-batch-import:${globalThis.crypto?.randomUUID?.() ?? Date.now()}`,
        title: tx("Importing Telegram channels"),
        message: tx("Checking channels: 0 of {total}", { total: inputs.length }),
        current: 0,
        total: inputs.length,
      });
      try {
        const result = await telegramChannelsApi.importBatchWithProgress(
          inputs,
          (item, current, total) => {
            if (item.success) successful += 1;
            else failed += 1;
            feedback.update({
              message: item.success
                ? tx("Imported {channel}", { channel: item.input })
                : tx("Could not import {channel}", { channel: item.input }),
              current,
              total,
              progressSummary: { successful, failed },
              details: item.error,
            });
          },
        );
        setChannels((current) => {
          const byId = new Map(current.map((channel) => [channel.id, channel]));
          result.channels.forEach((channel) => byId.set(channel.id, channel));
          return [...byId.values()];
        });
        setSelectedIds((current) => [
          ...new Set([
            ...current,
            ...result.channels.map((channel) => channel.id),
          ]),
        ]);
        if (result.failures.length) {
          const details = result.failures
            .map((failure) => `${failure.input}: ${failure.error}`)
            .join("\n");
          if (result.channels.length) {
            feedback.succeed({
              message: tx("Imported: {imported}, failed: {failed}", {
                imported: result.channels.length,
                failed: result.failures.length,
              }),
              details,
              progressSummary: {
                successful: result.channels.length,
                failed: result.failures.length,
              },
            });
          } else {
            feedback.fail({
              message: tx("Channels not imported: {count}", {
                count: result.failures.length,
              }),
              details,
              progressSummary: {
                successful: 0,
                failed: result.failures.length,
              },
            });
          }
        } else {
          feedback.succeed({
            message: tx("Channels imported: {count}", {
              count: result.channels.length,
            }),
            progressSummary: {
              successful: result.channels.length,
              failed: 0,
            },
          });
        }
      } catch (error) {
        feedback.fail({
          message: tx("Could not import the Telegram channels"),
          details: error instanceof Error ? error.message : undefined,
        });
        throw error;
      } finally {
        setImporting(false);
      }
    },
    [onError, operation, setChannels, setSelectedIds, tx],
  );

  return { importing, importReferences };
}
