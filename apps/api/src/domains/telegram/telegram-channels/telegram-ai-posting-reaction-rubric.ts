export const emojiVoteRubric =
  /(?:дві\s+реакції|две\s+реакции|two\s+(?:emoji\s+)?reactions|обираєте\s+наступну\s+тему)/iu;

const plainReactionsRubricName = 'Вибір за секунду · дві реакції';

export function isPlainReactionsRubric(name: unknown) {
  return typeof name === 'string' && name.trim() === plainReactionsRubricName;
}

export const publicationEmoji =
  /(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)/gu;

export const plainReactionsInstruction =
  'This rubric overrides generic formatting and emoji rules. The text must contain exactly three consecutive plain lines: one question without emoji, then two options in question order, each as a different one of ❤️ 👍 🔥, an em dash (—), and a distinct answer label. Use a single newline between lines. Include no voting invitation or call to action, heading, markup, hashtags or signature.';

const reactionLine = new RegExp(`^(${publicationEmoji.source}) — (.+)$`, 'u');

export function validPlainReactions(text: string) {
  const lines = text.split('\n');
  if (
    lines.length !== 3 ||
    !/^[^?]*\p{L}[^?]*\?$/u.test(lines[0]) ||
    lines[0].match(publicationEmoji)
  )
    return false;

  const first = lines[1].match(reactionLine);
  const second = lines[2].match(reactionLine);
  if (!first || !second) return false;

  if (![first[1], second[1]].every((value) => /^(?:❤️?|👍|🔥)$/u.test(value)))
    return false;

  const emoji = (value: string) => value.replace(/[\uFE0E\uFE0F]/gu, '');
  const label = (value: string) => value.normalize('NFKC').toLowerCase();
  return (
    emoji(first[1]) !== emoji(second[1]) &&
    label(first[2]) !== label(second[2]) &&
    [first[2], second[2]].every(
      (choice) =>
        /[\p{L}\p{N}]/u.test(choice) && !choice.match(publicationEmoji),
    )
  );
}
