import {
  nexeloqIconPresentation,
  type NexeloqIconKey,
  type ResolvedEmoji,
} from '@telegram-system/shared';

export type AutopilotReportIcon = NexeloqIconKey;

export const autopilotReportIcon = (key: AutopilotReportIcon): ResolvedEmoji =>
  nexeloqIconPresentation(key);
