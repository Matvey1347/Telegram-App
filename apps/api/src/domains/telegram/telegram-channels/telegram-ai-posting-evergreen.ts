/** `autopilotEvergreen`: automatic drafts may wait in stock for up to a year before they go out. */
export function usesAutopilotEvergreen(
  configuration: unknown,
  mode: 'MANUAL' | 'AUTOMATIC',
) {
  return (
    mode === 'AUTOMATIC' &&
    (configuration as { autopilotEvergreen?: unknown } | null | undefined)
      ?.autopilotEvergreen === true
  );
}

const undated =
  'The publication date is unknown: it may be any day within the next year.';

/** For the topic plan, the text, its repair and its review. Kept apart from the channel description, which is cut to length. */
export function telegramAiPostingEvergreenRule(isPostcard = false) {
  return [
    `EVERGREEN RULE (overrides the channel description, calendar, rubric, style and examples): ${undated}`,
    'Never mention or imply a season, weather, month, weekday, date, year, holiday, current event, news, trend, price, exchange rate, interest rate, discount, deadline or anything else that may be outdated in six months. Avoid words such as "today", "this week", "now", "recently" or "new" when they tie the post to a moment.',
    'If a subject depends on such facts, choose its timeless side instead.',
    isPostcard &&
      'Greetings by time of day (morning, day, evening, night) stay welcome; greetings by weekday, season or occasion do not.',
  ]
    .filter(Boolean)
    .join(' ');
}

/** For the picture itself: short, because the image brief already carries the scene. */
export const telegramAiPostingEvergreenImageRule = `${undated} Show no sign of a season, weather, holiday or date: no snow, autumn leaves, blossom, festive decorations, calendars or price tags.`;
