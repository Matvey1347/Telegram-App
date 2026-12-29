let generation = 0;
export const systemBotAccessGeneration = () => generation;
export const invalidateSystemBotAccess = () => {
  generation += 1;
};
