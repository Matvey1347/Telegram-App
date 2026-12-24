/** The reactions a reader has at hand in Telegram; anything rarer has to be searched for. */
const COMMON_REACTIONS = ['❤️', '👍', '🔥'];
// A plain emoji or the managed markup of a premium one.
const OPTION = /^[ \t]*((?:\*\*|__)?)(!\[[^\]]*\]\(tg:\/\/emoji\?id=\d+\)|\p{Extended_Pictographic}[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]*)([ \t]*[—–][ \t]+\S.*)$/u;
/** A call to react, or a question put to the reader, right next to the options. A question about something else is not one. */
const VOTE_CALL = /проголосуйте|голосуйте|реакцією|реакцию|тисніть|оберіть|обирайте|виберіть|\bvote\b/iu;
const ASKS_READER = /(?<!\p{L})(?:ви|вам|вас|ваш\p{L}*|ти|тебе|тобі|тво\p{L}+|обер\p{L}+|you|your)(?!\p{L})[^?]*\?[»"”*_ \t]*$|^[*_ \t«]*\p{L}+(?:[ \t]+\p{L}+)?\?[»"”*_ \t]*$/iu;

/**
 * Vote options go on consecutive lines, each with its own common reaction.
 * In a vote rubric the closing group is the vote even without a cue next to it.
 */
export function formatTelegramAiPostingVote(markup: string, voteRubric = false) {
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
    const near = lines[index] ?? '';
    return VOTE_CALL.test(near) || ASKS_READER.test(near);
  };
  const closing = voteRubric ? groups.at(-1) : undefined;
  for (const group of groups.reverse()) {
    if (group.length < 2 || group.length > COMMON_REACTIONS.length) continue;
    const options = group.map((index) => OPTION.exec(lines[index])!);
    if (group !== closing && !cues(group[0] - 1, -1) && !cues(group.at(-1)! + 1, 1)) continue;
    const free = COMMON_REACTIONS.filter((reaction) => !options.some(([, , emoji]) => emoji === reaction));
    const used = new Set<string>();
    const block = options.map(([, open, emoji, rest]) => {
      const reaction = COMMON_REACTIONS.includes(emoji) && !used.has(emoji) ? emoji : free.shift()!;
      used.add(reaction);
      return open + reaction + rest;
    });
    lines.splice(group[0], group.at(-1)! - group[0] + 1, ...block);
  }
  return lines.join('\n');
}
