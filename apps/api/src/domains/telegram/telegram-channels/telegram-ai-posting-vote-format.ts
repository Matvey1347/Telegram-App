/** The reactions a reader has at hand in Telegram; anything rarer has to be searched for. */
const COMMON_REACTIONS = ['❤️', '👍', '🔥'];
const OPTION = /^[ \t]*(\p{Extended_Pictographic}[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]*)([ \t]*[—–][ \t]+\S.*)$/u;
const VOTE_CUE = /реакці|проголосу|голосу|тисніть|react|vote/iu;

/** Vote options go on consecutive lines, each with its own common reaction. */
export function formatTelegramAiPostingVote(markup: string) {
  const lines = markup.split('\n');
  const groups: number[][] = [];
  lines.forEach((line, index) => {
    if (!OPTION.test(line)) return;
    const previous = groups.at(-1);
    if (previous && lines.slice(previous.at(-1)! + 1, index).every((gap) => !gap.trim())) previous.push(index);
    else groups.push([index]);
  });
  const cued = VOTE_CUE.test(markup);
  for (const group of groups.reverse()) {
    if (group.length < 2 || group.length > COMMON_REACTIONS.length) continue;
    const options = group.map((index) => OPTION.exec(lines[index])!);
    // Without a call to react, a list is a vote only if it already uses a reaction.
    if (!cued && !options.some(([, emoji]) => COMMON_REACTIONS.includes(emoji) || emoji === '😂')) continue;
    const free = COMMON_REACTIONS.filter((reaction) => !options.some(([, emoji]) => emoji === reaction));
    const used = new Set<string>();
    const block = options.map(([, emoji, rest]) => {
      const reaction = COMMON_REACTIONS.includes(emoji) && !used.has(emoji) ? emoji : free.shift()!;
      used.add(reaction);
      return reaction + rest;
    });
    lines.splice(group[0], group.at(-1)! - group[0] + 1, ...block);
  }
  return lines.join('\n');
}
