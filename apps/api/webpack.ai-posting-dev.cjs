/**
 * Local AI-posting API: a cold type-check of the whole API does not fit the
 * ForkTsChecker default of 2 GB and aborts the dev server. Raise only its limit.
 */
module.exports = (config) => {
  for (const plugin of config.plugins ?? []) {
    if (plugin?.constructor?.name === "ForkTsCheckerWebpackPlugin" && plugin.options?.typescript) {
      plugin.options.typescript.memoryLimit = 6144;
    }
  }
  return config;
};
