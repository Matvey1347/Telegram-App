/** The first characters of a text; half an emoji could not be stored. */
export const cutText = (text: string, limit: number) =>
  [...text].slice(0, limit).join('');
