import type {
  CreateCrossPromotionPlanPayload,
  UpdateCrossPromotionPlanDetails,
  CrossPromotionPlan,
  CrossPromotionPlanKind,
  TelegramChannelNetworkOption,
} from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import type { CreateSlot } from "@/hooks/use-create-request";
import type { CrossPromotionModalMode } from "./cross-promotion-modal-title";
import type { PromotionKind } from "./cross-promotion-create-steps";

export type CrossPromotionPlanModalProps = {
  open: boolean;
  kind: CrossPromotionPlanKind;
  onBack?: () => void;
  /** The v2 window switches the type with its tabs instead of a separate question. */
  onKind?: (kind: PromotionKind) => void;
  initialDraftId?: string | null;
  slot?: CreateSlot | null;
  initial: CrossPromotionPlan | null;
  mode?: CrossPromotionModalMode;
  channels: TelegramChannel[];
  networks: TelegramChannelNetworkOption[];
  networkOptionsState?: "refreshing" | "unavailable";
  loading: boolean;
  saving: boolean;
  onClose: () => void;
  onSubmit: (payload: CreateCrossPromotionPlanPayload, workspaceId?: string) => Promise<unknown>;
  onReplaceAndPublishNow?: (
    payload: CreateCrossPromotionPlanPayload,
  ) => Promise<unknown>;
  onUpdatePublicationInTelegram?: (
    publicationId: string,
    payload: CreateCrossPromotionPlanPayload,
  ) => Promise<unknown>;
  onReplacePublicationAndPublishNow?: (
    publicationId: string,
    payload: CreateCrossPromotionPlanPayload,
  ) => Promise<unknown>;
  onUpdatePublicationChannelSchedule?: (
    publicationId: string,
    channelId: string,
    payload: CreateCrossPromotionPlanPayload,
  ) => Promise<unknown>;
  onReplacePublicationChannelSchedule?: (
    publicationId: string,
    channelId: string,
    payload: CreateCrossPromotionPlanPayload,
  ) => Promise<unknown>;
  onSaveDraft: (
    draft: Record<string, unknown>,
    id?: string,
  ) => Promise<unknown>;
  onApplyPublicationEdits?: (ids: string[], payload: CreateCrossPromotionPlanPayload) => Promise<unknown>;
  onUpdateDetails?: (details: UpdateCrossPromotionPlanDetails) => Promise<unknown>;
};
