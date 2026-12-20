import { BadGatewayException } from '@nestjs/common';
import type { TelegramChannelAiPlanningContextService } from './telegram-channel-ai-planning-context.service';
import type { TelegramAiPostingSourceService } from './telegram-ai-posting-source.service';
import { telegramAiPostingLanguageName } from './telegram-ai-posting-language';
import {
  editorialDescription,
  mandatoryChannelRules,
} from './telegram-ai-posting-prompts';
import { parseTelegramAiPostingJson } from './telegram-ai-posting-json';
import type { telegramAiPostingEditorialSelection } from './telegram-ai-posting-editorial-selection';
import type { TelegramAiPostingMediaPreference } from './telegram-ai-posting-media-preferences';
import {
  readTelegramAiPostingVisualDirection,
  type TelegramAiPostingVisualDirection,
} from './telegram-ai-posting-visual-direction';
import { recentTelegramAiPostingHistory } from './telegram-ai-posting-learning';

export function telegramAiPostingPlanningContextText(
  context: Awaited<ReturnType<TelegramChannelAiPlanningContextService['read']>>,
) {
  return JSON.stringify({
    schedule: context.schedule,

  });
}

export function telegramAiPostingPlanPrompt(
  config: Record<string, any>,
  context: Awaited<ReturnType<TelegramAiPostingSourceService['collect']>>,
  calendar: string,
  count: number,
  previousDrafts: Array<{ topic: string; title: string; text: string }> = [],
  selections: ReturnType<typeof telegramAiPostingEditorialSelection>[] = [],
  media: Array<TelegramAiPostingMediaPreference | undefined> = [],
  directions: Array<TelegramAiPostingVisualDirection | undefined> = [],
) {
  const language =
    telegramAiPostingLanguageName(
      (typeof config.language === 'string' ? config.language : '') ||
        context.editorialProfile.language,
    ) || 'English';
  const profile = editorialDescription(config);
  const recentHistory = recentTelegramAiPostingHistory(context.history);
  const lengthPolicy =
    config.variedLength === false
      ? 'Prefer a consistent medium length, expanding only when the topic needs more explanation.'
      : 'Choose each publication length automatically from the topic complexity; use short, medium or long as appropriate and do not force a pattern.';
  const slots = selections.map(({ sphere, parentSphere, rubric, lengths }, index) => ({
    position: index + 1,
    sphere: parentSphere?.name ?? sphere?.name,
    subSphere: parentSphere ? sphere?.name : undefined,
    scope: sphere?.description?.slice(0, 360),
    visual: directions[index] ?? media[index]?.name,
    rubric: rubric?.name,
    goal: rubric?.goal?.slice(0, 180),
    length: lengths.length === 1 ? lengths[0].name : undefined,
  }));
  const assignments = (slots.some(({ sphere, rubric, length }) => sphere || rubric || length) || directions.some(Boolean))
    ? `Treat the assigned subsphere as the required main subject, with the parent sphere as context. Use the assigned rubric and plan a topic that fits its length and visual direction. Choose different core problems, situations and reader actions across the batch. Treat two posts about the same practical outcome (such as better sleep) as too similar even if the angle or object differs. If the assignment calls for a real portrait or documented interface, name the specific person or product so a verifiable image can be found. For a quotation or portrait, vary public figures across batches and never choose a person already featured in the supplied recent posts or test batches. Consider people from different countries, professions and eras when the rubric calls for a portrait. Use verifiable quotations and follow the channel’s author preferences. A quote can use a landscape, still life, illustration or metaphor instead of the author’s likeness. Respect the assigned visual form. For an assigned morning encouragement format, plan a brief original wish and a simple photo tied to its mood or scene. Return in that order, with no length or format prefixes. ASSIGNMENTS: ${JSON.stringify(slots)}.`
    : lengthPolicy;
  const formInstruction = directions.some(Boolean)
    ? ' For each topic also return visualForm: still-life, illustration, landscape, abstract or documentary. Use the assigned visual form unless it cannot honestly illustrate that topic (a meal, recipe, object or indoor everyday situation cannot be an outdoor landscape, and a landscape cannot show a plate of food); then prefer a different topic that fits the form, and only if none fits use the closest of the five forms.'
    : '';
  const shape = directions.some(Boolean)
    ? '{"topics":[{"topic":string,"visualForm":string}]}'
    : '{"topics":[string]}';
  return `Return only JSON with ${shape}.${formInstruction} Suggest exactly ${count} distinct Telegram post topics in ${language}. Each topic must be a single string of 8–180 characters. ${assignments} Avoid any duplicates or close paraphrases of existing, scheduled and previously evaluated test posts. Use editorial profile, allowed source material, publication calendar, spheres and rubrics.\nCHANNEL DESCRIPTION\n${profile.slice(0, 3000)}\n${mandatoryChannelRules(config)}\n${typeof config.learningBlock === 'string' ? config.learningBlock.slice(0, 1500) : 'ЧТО РАБОТАЕТ В КАНАЛЕ\nДанных пока мало.'}\nCHANNEL DATA ${JSON.stringify(context.editorialProfile).slice(0, 1500)}\nCALENDAR ${calendar.slice(0, 1500)}\nSOURCES ${JSON.stringify(context.sourceContexts).slice(0, 3500)}\nEXISTING POSTS ${JSON.stringify(context.existingPosts).slice(0, 3000)}\nHISTORY — только для защиты от повторов\n${JSON.stringify(recentHistory).slice(0, 1500)}\nPREVIOUS TEST BATCHES ${JSON.stringify(previousDrafts.map(({ topic, title }) => topic || title).filter(Boolean)).slice(0, 3500)}\nSPHERES ${JSON.stringify(config.spheres ?? []).slice(0, 3500)}; RUBRICS ${JSON.stringify(config.rubrics ?? []).slice(0, 3500)}`;
}

/** Correction appended to the second planning attempt; it keeps the JSON shape of the first request. */
export function telegramAiPostingPlanRetryInstruction(count: number) {
  return `\nThe previous plan was invalid or repeated an existing topic. Use different subjects and exactly ${count} unique topics, in assignment order, in exactly the JSON shape requested above and with no other prose.`;
}

export function parseTelegramAiPostingTopics(reply: string, count: number) {
  const items: unknown = parseTelegramAiPostingJson(reply)?.topics;
  if (!Array.isArray(items) || items.length !== count)
    throw new BadGatewayException('AI_POSTING_PLAN_INVALID');

  const topics = items.map((item: unknown) => {
    const value = item && typeof item === 'object' && 'topic' in item ? item.topic : item;
    return typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : '';
  });
  if (topics.some((topic) => topic.length < 8 || topic.length > 500) ||
      new Set(topics.map((topic) => topic.toLowerCase())).size !== count)
    throw new BadGatewayException('AI_POSTING_PLAN_INVALID');
  return topics;
}

/** The visual form the planner confirmed (or corrected) for each topic; undefined where it gave none. */
export function readTelegramAiPostingPlannedForms(reply: string, count: number) {
  const items: unknown = parseTelegramAiPostingJson(reply)?.topics;
  if (!Array.isArray(items) || items.length !== count) return [];
  return items.map((item: unknown) =>
    item && typeof item === 'object' && 'visualForm' in item
      ? readTelegramAiPostingVisualDirection((item as { visualForm?: unknown }).visualForm)
      : undefined);
}
