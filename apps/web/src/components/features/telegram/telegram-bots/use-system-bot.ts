import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { configuredBotsApi } from "@/lib/features/telegram/configured-bots-api";
import { telegramAccountKeys } from "@/lib/query-keys";
import { useAppToast } from "@/providers/toast-provider";
import { useUiText } from "@/i18n/ui-text";

/** System bot data and actions, shared by the classic card and the v2 one. */
export function useSystemBot() {
  const tx = useUiText();
  const qc = useQueryClient();
  const { pushToast } = useAppToast();
  const [editingEnvironment, setEditingEnvironment] = useState<
    "LOCAL" | "PRODUCTION" | null
  >(null);
  const overview = useQuery({
    queryKey: telegramAccountKeys.configuredBots(),
    queryFn: configuredBotsApi.overview,
  });
  const updateProfile = useMutation({
    mutationFn: (input: {
      environment: "LOCAL" | "PRODUCTION";
      name?: string;
      description?: string;
    }) => configuredBotsApi.updateSystemProfile(input.environment, input),
    onSuccess: (data) => {
      qc.setQueryData(telegramAccountKeys.configuredBots(), data);
      setEditingEnvironment(null);
      pushToast(tx("System bot updated in Telegram."), "success");
    },
    onError: () => pushToast(tx("Could not update the system bot."), "error"),
  });
  const refresh = async () => {
    await configuredBotsApi.refreshSystemAvatars();
    await overview.refetch();
  };
  return {
    overview,
    systemBot: overview.data?.systemBot,
    updateProfile,
    refresh,
    editingEnvironment,
    setEditingEnvironment,
  };
}
