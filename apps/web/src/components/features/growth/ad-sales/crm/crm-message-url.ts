/** Strip surrounding prose punctuation while preserving balanced URL parentheses. */
export function trimMessageUrl(value: string) {
  let result = value;
  let previous: string;
  do {
    previous = result;
    result = result.replace(/[.,!?;:]+$/, "").replace(/(?:\*\*|__|\+\+|~~|\|\|)+$/, "");
    const opens = (result.match(/\(/g) ?? []).length;
    const closes = (result.match(/\)/g) ?? []).length;
    if (closes > opens && result.endsWith(")")) result = result.slice(0, -1);
  } while (result !== previous);
  return result;
}
