import type { LeadPreparationSummary } from "./telegram-lead-qualification";
import type { AiOperationView } from "./ai-usage";
export const LEAD_SOURCE_TYPES = [
  "TELEGRAM_CHANNEL",
  "MANUAL_IMPORT",
  "APPROVED_EXTERNAL_SOURCE",
] as const;
export type LeadSourceType = (typeof LEAD_SOURCE_TYPES)[number];
export type LeadMonitoringState =
  | "ACTIVE"
  | "PAUSED"
  | "DISABLED"
  | "ACCESS_LOST";
export type LeadHistoryJob = {
  sourceId: string;
  generationId?: string | null;
  phase: "HISTORY_COLLECTION_ONLY";
  status: "RUNNING" | "PAUSING" | "PAUSED" | "COMPLETED" | "FAILED";
  cutoffAt: string;
  pages: number;
  received: number;
  coverage: "UNPROVEN" | "GAPPED";
  lastErrorCode: string | null;
  startedAt: string;
  completedAt: string | null;
};
export type LeadHistoryCommandKind = "START" | "PAUSE" | "RESUME";
export type LeadHistoryCommandInput = {
  clientCommandId: string;
  kind: LeadHistoryCommandKind;
  expectedGenerationId: string | null;
};
export type LeadHistoryCommandReceipt = {
  id: string;
  sourceId: string;
  clientCommandId: string;
  kind: LeadHistoryCommandKind;
  generationId: string | null;
  acceptedAt: string;
  collection: LeadHistoryJob | null;
  analysisEnabled: boolean;
};
export type LeadPipelineProgress = {
  collection: LeadHistoryJob | null;
  controls?: {
    canStart: boolean;
    canPause: boolean;
    canResume: boolean;
    restartRequired: boolean;
  };
  analysisEnabled: boolean;
  reconciliationPending: boolean;
  admittedAiOperations: number;
  analysis: {
    waiting: number;
    running: number;
    completed: number;
    needsMetadata: number;
    needsMediaAnalysis: number;
    failed: number;
    unknown: number;
    other: number;
  };
};
export type LeadSourceStatus =
  | LeadMonitoringState
  | "LOW_YIELD"
  | "NO_ADS_30D"
  | "INSUFFICIENT_COVERAGE";
export const LEAD_AD_CLASSES = [
  "ADVERTISEMENT",
  "MUTUAL_PROMOTION",
  "ORGANIC_CONTENT",
  "UNKNOWN",
] as const;
export type LeadAdClass = (typeof LEAD_AD_CLASSES)[number];
export type LeadRiskStatus =
  | "SUSPICIOUS"
  | "NEEDS_REVIEW"
  | "REJECTED"
  | "ACCEPTABLE";
export type LeadReviewStatus = "PENDING" | "APPROVED" | "REJECTED" | "MERGED";
export type LeadContact = {
  type: "TELEGRAM" | "INSTAGRAM" | "WEBSITE" | "PUBLIC_BUSINESS_CONTACT";
  value: string;
  role:
    | "ADVERTISED_DESTINATION"
    | "ADVERTISER"
    | "SALES_CONTACT"
    | "AGENCY"
    | "UNKNOWN";
  evidence: string;
  evidenceUrl?: string;
  evidenceSource?: "TEXT" | "INLINE_BUTTON" | "TEXT_URL" | "ENTITY" | "PUBLIC_PROFILE";
  purpose?: "CONTACT_FOR_ADS" | "PROJECT_CONTACT" | "UNKNOWN";
  confirmed?: boolean;
};
export type LeadClassification = {
  classification: LeadAdClass;
  commercialIntent: boolean;
  niche: string;
  offerType: string;
  hasContact: boolean;
  relevance: "RELEVANT" | "POSSIBLE" | "NOT_RELEVANT" | "UNKNOWN";
  confidence: number;
  risks: string[];
  evidence: string[];
};
export type LeadExtraction = {
  projectName: string;
  productName: string;
  contacts: LeadContact[];
  warnings: string[];
};
export type LeadSourceMetrics = {
  observedPosts: number;
  advertisements: number;
  mutualPromotions?: number;
  uniqueCandidates: number;
  confirmedContacts: number;
  confirmedLeads: number;
  qualifiedLeads: number;
  rejectedCandidates: number;
  rejectedMaterials: number;
};
export type LeadSourceView = {
  id: string;
  workspaceId: string;
  type: LeadSourceType;
  normalizedKey: string;
  channelId: string | null;
  username: string | null;
  title: string;
  url: string | null;
  accountId: string | null;
  accessType: string;
  addedVia: string;
  processingReference: string;
  allowOwnChannel: boolean;
  monitoringState: LeadMonitoringState;
  status: LeadSourceStatus;
  createdAt: string;
  lastObservedAt: string | null;
  lastAdAt: string | null;
  coverageFrom: string | null;
  coverageTo: string | null;
  coverageState: string;
  lastErrorCode: string | null;
  metrics: LeadSourceMetrics;
  priority: number | null;
  priorityStatus: "RANKED" | "INSUFFICIENT_DATA";
};
export type LeadTargetEvidence = {
  kind:
    | "TELEGRAM_USERNAME"
    | "TELEGRAM_CHANNEL_ID"
    | "PUBLIC_URL"
    | "PRIVATE_INVITE";
  value: string;
  origin:
    | "TEXT"
    | "ENTITY"
    | "TEXT_URL"
    | "INLINE_BUTTON"
    | "MENTION"
    | "FORWARD";
  confidence: "UNVERIFIED" | "CANONICAL";
};
export type LeadPromotionView = {
  status: "AD" | "POSSIBLE_VP" | "RECIPROCAL_PROMOTION_EVIDENCED";
  sourceChannelId: string;
  targetChannelId: string;
  publishedAt: string;
  verificationStatus: "PROMOTION_VERIFIED" | "RECIPROCAL_PROMOTION_EVIDENCED";
  classificationVersion: string;
  evidence: string[];
  reciprocal: {
    observationId: string;
    publishedAt: string;
    messageUrl: string | null;
  } | null;
};
export type LeadObservationView = {
  id: string;
  sourceId: string;
  sourceTitle: string;
  externalMessageId: string;
  messageUrl: string | null;
  publishedAt: string;
  observedAt: string;
  expiresAt: string;
  text: string;
  links: string[];
  contentHash: string;
  originalStatus: "OBSERVED" | "DELETED" | "ACCESS_LOST" | "UNKNOWN";
  processingStatus: string;
  classificationVersion: string | null;
  prefilterDecision?: 'LIKELY_AD' | 'LIKELY_VP' | 'UNKNOWN' | null;
  classification: LeadClassification | null;
  targetEvidence?: LeadTargetEvidence[];
  promotion?: LeadPromotionView | null;
  extraction: LeadExtraction | null;
  candidateId: string | null;
  reviewStatus: LeadReviewStatus;
  classificationOperation: AiOperationView | null;
  extractionOperation: AiOperationView | null;
};
export type LeadCandidateView = {
  preparation?: LeadPreparationSummary;
  id: string;
  workspaceId: string;
  title: string;
  niche: string;
  offerType: string;
  contacts: LeadContact[];
  riskStatus: LeadRiskStatus;
  risks: string[];
  reviewStatus: LeadReviewStatus;
  contactId: string | null;
  revision: number;
  createdAt: string;
  latestPublishedAt?: string | null;
  expiresAt: string;
  sources: Array<{ id: string; title: string; url: string | null; username?: string | null }>;
  observations: LeadObservationView[];
  hasMoreObservations: boolean;
  aliases: Array<{ id: string; title: string; reason: string }>;
  reviewHistory: Array<{ at: string; action: string; actorUserId: string }>;
};
export type LeadPage<T> = {
  total?: number;
  items: T[];
  hasMore: boolean;
  nextCursor: string | null;
};
export type LeadDiscoveryConfig = {
  enabled: boolean;
  canManage: boolean;
  canReview: boolean;
  canAnalyze: boolean;
  maxSources: number;
  maxPostsPerDay: number;
  maxSourceImport: number;
  maxMaterialBatch: number;
};
export type LeadAccountView = { id: string; label: string; live: boolean };
export type LeadAvailableChannel = {
  channelId: string;
  username: string | null;
  title: string;
  url: string | null;
  isOwn: boolean;
  eligibleForSelection: boolean;
};
