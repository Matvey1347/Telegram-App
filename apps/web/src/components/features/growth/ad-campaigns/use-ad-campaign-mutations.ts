"use client";

import type { CampaignInviteRule } from "@telegram-system/shared";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { adCampaignsApi } from "@/lib/api";
import { useAppToast } from "@/providers/toast-provider";
import {
  accountKeys,
  adCampaignKeys,
  dashboardKeys,
  telegramChannelKeys,
} from "@/lib/query-keys";
import { useUiText } from "@/i18n/ui-text";

function affectedKeys() {
  return [
    adCampaignKeys.list(),
    accountKeys.accounts(),
    accountKeys.transactions(),
    dashboardKeys.summary(),
    telegramChannelKeys.lists(),
    telegramChannelKeys.cardLists(),
    telegramChannelKeys.trafficAttributions(),
  ];
}

export function useAdCampaignMutations() {
  const tx = useUiText();
  const queryClient = useQueryClient();
  const { pushToast } = useAppToast();
  const saveWindows = async (id: string, windows: Array<CampaignInviteRule & { inviteLinkId: string }>) => {
    const result = await adCampaignsApi.setInviteLinkWindows(id, windows);
    queryClient.setQueryData(adCampaignKeys.inviteLinkWindows(id), result.windows);
    if (result.failed.length) pushToast(tx("Counting settings are saved, but Telegram returned no data for some links. Refresh the links later."), "info");
  };
  const invalidateAffected = () =>
    Promise.all(
      affectedKeys().map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );
  const createMutation = useMutation({
    mutationFn: async (payload: Omit<Parameters<typeof adCampaignsApi.create>[0], "inviteLinkWindows"> & { inviteLinkWindows?: Record<string, CampaignInviteRule> }) => {
      const { inviteLinkWindows, ...campaign } = payload;
      const result = await adCampaignsApi.create(campaign);
      if (inviteLinkWindows && Object.values(inviteLinkWindows).some((rule) => rule.fromDate || rule.currentRequests)) {
        const windows = (Array.isArray(payload.inviteLinkIds) ? payload.inviteLinkIds as string[] : []).map((inviteLinkId) => ({ inviteLinkId, ...inviteLinkWindows[inviteLinkId] }));
        await saveWindows(result.id, windows);
      }
      return result;
    },
    onSuccess: () => void invalidateAffected(),
  });
  const updateMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: Omit<Parameters<typeof adCampaignsApi.update>[1], "inviteLinkWindows"> & { inviteLinkWindows?: Record<string, CampaignInviteRule> };
    }) => {
      const { inviteLinkWindows, ...campaign } = payload;
      return adCampaignsApi.update(id, campaign).then(async (result) => {
        if (inviteLinkWindows) {
          const windows = (Array.isArray(payload.inviteLinkIds) ? payload.inviteLinkIds as string[] : []).map((inviteLinkId) => ({ inviteLinkId, ...inviteLinkWindows[inviteLinkId] }));
          await saveWindows(id, windows);
        }
        return result;
      });
    },
    onSuccess: () => void invalidateAffected(),
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => adCampaignsApi.remove(id),
    onSuccess: () => {
      void invalidateAffected();
      void queryClient.invalidateQueries({ queryKey: ["ad-hypotheses"] });
      void queryClient.invalidateQueries({ queryKey: ["promos"] });
    },
  });
  return { createMutation, updateMutation, deleteMutation };
}
