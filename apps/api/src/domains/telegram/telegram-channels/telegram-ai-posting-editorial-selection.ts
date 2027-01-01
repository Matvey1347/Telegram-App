import type { TelegramAiPostingDateWindow } from './telegram-ai-posting-date-window';
import type { TelegramAiPostingVisualDirection } from './telegram-ai-posting-visual-direction';
import { telegramAiPostingSphereWeights } from './telegram-ai-posting-analysis-configuration';
import { telegramAiPostingVisibleText } from './telegram-ai-posting-render';

type EditorialUse = {
  sphere?: { id?: string } | null;
  rubric?: { id?: string } | null;
};

/** Rubric balance looks at the latest selections only, so a long-neglected format cannot repeat for days to "catch up". */
export const TELEGRAM_AI_POSTING_RUBRIC_WINDOW = 24;
/** A rubric used in this many latest selections (two days of four posts) is skipped while any other fits. */
export const TELEGRAM_AI_POSTING_RUBRIC_COOLDOWN = 8;

/**
 * The selection expects oldest first. Saved-draft usage arrives newest first; test runs arrive newest run first with their
 * publications already in ascending order. Runs are placed after the saved drafts, so the current batch lands last.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function telegramAiPostingChronologicalUses(inventoryNewestFirst: any[], runs: Array<{ runIndex: number; use: any }>): any[] {
  const byRun = runs
    .map((entry, order) => ({ ...entry, order }))
    .sort((left, right) => right.runIndex - left.runIndex || left.order - right.order)
    .map(({ use }) => use);
  return [...inventoryNewestFirst].reverse().concat(byRun);
}

export function telegramAiPostingEditorialStep(config: Record<string, unknown>, index: number, savedLengthId?: string) {
  const rotation: Array<{ lengthId?: string; rubricId?: string; visualDirection?: string }> =
    config.variedLength !== false && Array.isArray(config.editorialRotation) ? config.editorialRotation : [];
  return savedLengthId
    ? rotation.find((step) => step?.lengthId === savedLengthId)
    : rotation[index % rotation.length];
}

export function telegramAiPostingEditorialSelection(
  config: Record<string, any>,
  editorialIndex: number,
  lengthIndex = editorialIndex,
  recent: EditorialUse[] = [],
  rubricBoost: ReadonlyMap<string, number> = new Map(),
) {
  const leastUsed = <T extends { id: string }>(allChoices: T[], field: keyof EditorialUse, offset: number) => {
    let choices = allChoices;
    const history = field === 'rubric' ? recent.slice(-TELEGRAM_AI_POSTING_RUBRIC_WINDOW) : recent;
    if (field === 'rubric') {
      const cooling = new Set(history.slice(-TELEGRAM_AI_POSTING_RUBRIC_COOLDOWN).map((item) => item?.rubric?.id));
      const rested = choices.filter(({ id }) => !cooling.has(id));
      if (rested.length && rested.length < choices.length) choices = rested;
    }
    const usage = new Map<string, number>();
    for (const item of history) {
      const id = item?.[field]?.id;
      if (id) usage.set(id, (usage.get(id) ?? 0) + 1);
    }
    const priority = (id: string) => (usage.get(id) ?? 0) - (field === 'rubric' ? rubricBoost.get(id) ?? 0 : 0);
    const minimum = Math.min(...choices.map(({ id }) => priority(id)));
    const tied = choices.filter(({ id }) => priority(id) === minimum);
    // Among equally used choices prefer the one used longest ago (never used first), so a format never repeats back to back.
    const lastUsed = new Map<string, number>();
    history.forEach((item, index) => {
      const id = item?.[field]?.id;
      if (id) lastUsed.set(id, index);
    });
    const oldest = Math.min(...tied.map(({ id }) => lastUsed.get(id) ?? -1));
    const available = field === 'rubric' ? tied.filter(({ id }) => (lastUsed.get(id) ?? -1) === oldest) : tied;
    return available[offset % available.length] ?? null;
  };
  const spheres = (
    Array.isArray(config.spheres)
      ? config.spheres
      : []
  ).filter(
    (item: any) =>
      item && typeof item.id === 'string',
  );
  const roots = spheres.filter((item: any) => !item.parentId);
  const primarySpheres = roots.filter(
    (item: any) => item.tier === 'PRIMARY',
  );
  const secondarySpheres = roots.filter(
    (item: any) => item.tier !== 'PRIMARY',
  );
  const desiredTier =
    editorialIndex % 2 === 0 ? primarySpheres : secondarySpheres;
  const sphereChoices = desiredTier.length
    ? desiredTier
    : primarySpheres.length
      ? primarySpheres
      : secondarySpheres;
  const parentUsage = recent.map((item) => ({
    sphere: roots.find(({ id }) => id === item.sphere?.id || spheres.some((sphere) => sphere.id === item.sphere?.id && sphere.parentId === id)),
  }));
  const rotation = Math.floor(editorialIndex / 2);
  const parentCounts = new Map<string, number>();
  for (const item of parentUsage) {
    if (item.sphere) parentCounts.set(item.sphere.id, (parentCounts.get(item.sphere.id) ?? 0) + 1);
  }
  const minimum = Math.min(...sphereChoices.map(({ id }) => parentCounts.get(id) ?? 0));
  const leastRepresented = sphereChoices.filter(({ id }) => (parentCounts.get(id) ?? 0) === minimum);
  const weights = telegramAiPostingSphereWeights(config.sphereWeights, roots);
  const weighted = Object.values(weights).some((weight) => weight > 0);
  const activeRoots = roots.filter(({ id }) => (weights[id] ?? 1) > 0);
  const totalWeight = activeRoots.reduce((total, { id }) => total + (weights[id] ?? 1), 0);
  const totalUsed = activeRoots.reduce((total, { id }) => total + (parentCounts.get(id) ?? 0), 0);
  const deficit = (id: string) =>
    ((weights[id] ?? 1) / totalWeight) * (totalUsed + 1) - (parentCounts.get(id) ?? 0);
  let parent = weighted
    ? [...activeRoots].sort((left, right) => deficit(right.id) - deficit(left.id))[0]
    : leastRepresented[rotation % leastRepresented.length] ?? null;
  const children = parent ? spheres.filter((item: any) => item.parentId === parent.id) : [];
  let selectedSphere = leastUsed(children, 'sphere', editorialIndex) ?? parent;
  const rubrics = (Array.isArray(config.rubrics) ? config.rubrics : []).filter(
    (item: any) => item && (!item.sphereId || spheres.some(({ id }) => id === item.sphereId)),
  );
  const textBudget = 4096 - telegramAiPostingVisibleText(String(config.ending ?? '')).length - 40;
  const lengths = (Array.isArray(config.lengths) ? config.lengths : [])
    .filter((item: any) => item && (item.minCharacters ?? 0) <= textBudget)
    .sort((left: any, right: any) => (left.minCharacters ?? 0) - (right.minCharacters ?? 0));
  const acceptsLength = (rubric: any, length: any) =>
    !rubric.lengthIds?.length || rubric.lengthIds.includes(length.id);
  const scopedRubrics = weighted ? rubrics.filter((rubric) =>
    !rubric.sphereId || [selectedSphere?.id, parent?.id].includes(rubric.sphereId),
  ) : rubrics;
  const usableLengths = lengths.filter((length) =>
    !scopedRubrics.length || scopedRubrics.some((rubric) => acceptsLength(rubric, length)),
  );
  const varietyOrder = [usableLengths[0], usableLengths.at(-1), ...usableLengths.slice(1, -1)]
    .filter((length, index, list) => length && list.indexOf(length) === index);
  const step = telegramAiPostingEditorialStep(config, lengthIndex);
  const scheduledLength = lengths.find(({ id }) => id === step?.lengthId);
  const selectedLength = scheduledLength ??
    (config.variedLength !== false && varietyOrder.length ? varietyOrder[lengthIndex % varietyOrder.length] : null);
  const compatibleRubrics = selectedLength ? rubrics.filter((rubric) => acceptsLength(rubric, selectedLength)) : rubrics;
  const scheduledRubric = scheduledLength ? compatibleRubrics.find(({ id }) => id === step?.rubricId) : undefined;
  const compactRubrics = typeof selectedLength?.maxCharacters === 'number' && selectedLength.maxCharacters <= 99
    ? compatibleRubrics.filter((rubric) => (!weighted || scopedRubrics.includes(rubric)) && rubric.lengthIds?.length &&
      rubric.lengthIds.every((id: string) => lengths.find((length) => length.id === id)?.maxCharacters < 300)) : [];
  const assignedRubric = scheduledRubric ?? leastUsed(compactRubrics, 'rubric', rotation);
  if (assignedRubric?.sphereId) {
    const assignedSphere = spheres.find(({ id }) => id === assignedRubric.sphereId);
    if (assignedSphere) {
      parent = assignedSphere.parentId
        ? roots.find(({ id }) => id === assignedSphere.parentId) ?? null
        : assignedSphere;
      selectedSphere = assignedSphere;
    }
  }
  const choices = compatibleRubrics.filter((rubric) =>
    !rubric.sphereId || [selectedSphere?.id, parent?.id].includes(rubric.sphereId),
  );
  const rubric = assignedRubric ?? leastUsed(choices, 'rubric', editorialIndex);
  return {
    sphere: selectedSphere,
    parentSphere: selectedSphere?.parentId ? parent : null,
    rubric,
    lengths: selectedLength ? [selectedLength] : lengths.filter((length) => !rubric || acceptsLength(rubric, length)),
  };
}

export type TelegramAiPostingEditorialAssignment = {
  visualDirection?: TelegramAiPostingVisualDirection;
  visualMotif?: string;
  postcardOrdinal?: number;
  dateWindow?: TelegramAiPostingDateWindow;
  mediaPreferenceId?: string;
  sphereId?: string;
  rubricId?: string;
  lengthId?: string;
};

export function restoreTelegramAiPostingEditorialSelection(
  config: Record<string, any>,
  saved: TelegramAiPostingEditorialAssignment,
  legacyVote = false,
): ReturnType<typeof telegramAiPostingEditorialSelection> {
  const spheres = Array.isArray(config.spheres) ? config.spheres : [];
  const rubrics = Array.isArray(config.rubrics) ? config.rubrics : [];
  const lengths = Array.isArray(config.lengths) ? config.lengths : [];
  const sphere = spheres.find((item) => item?.id === saved.sphereId) ?? null;
  const rubric = rubrics.find((item) => item?.id === saved.rubricId) ??
    (legacyVote ? rubrics.find((item) => !item?.sphereId && /дві реакції|две реакции|two reactions/iu.test(item?.name ?? '')) : null) ?? null;
  const allowed = lengths.filter((item) => !rubric?.lengthIds?.length || rubric.lengthIds.includes(item.id));
  const length = allowed.find((item) => item?.id === saved.lengthId);
  return {
    sphere,
    parentSphere: sphere?.parentId ? spheres.find((item) => item?.id === sphere.parentId) ?? null : null,
    rubric,
    lengths: length ? [length] : allowed,
  };
}
