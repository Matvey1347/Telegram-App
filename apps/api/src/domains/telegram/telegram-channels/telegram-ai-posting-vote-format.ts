/** The reactions a reader has at hand in Telegram; anything rarer has to be searched for. */
const COMMON_REACTIONS = ['❤️', '👍', '🔥'];
// A plain emoji or the managed markup of a premium one.
const OPTION = /^[ \t]*(!\[[^\]]*\]\(tg:\/\/emoji\?id=\d+\)|\p{Extended_Pictographic}[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]*)([ \t]*[—–][ \t]+\S.*)$/u;
/** A question or a call to react right next to the options; a list elsewhere in such a post is not a vote. */
const VOTE_CUE = /\?[»"”*_ \t]*$|проголосуйте|голосуйте|реакцією|реакцию|тисніть|оберіть|обирайте|виберіть|\bvote\b/iu;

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
  const cues = (from: number, step: 1 | -1) => {
    let index = from;
    while (lines[index] !== undefined && !lines[index].trim()) index += step;
    return VOTE_CUE.test(lines[index] ?? '');
  };
  for (const group of groups.reverse()) {
    if (group.length < 2 || group.length > COMMON_REACTIONS.length) continue;
    const options = group.map((index) => OPTION.exec(lines[index])!);
    if (!cues(group[0] - 1, -1) && !cues(group.at(-1)! + 1, 1)) continue;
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
