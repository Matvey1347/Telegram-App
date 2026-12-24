const classic = require('./ad-multi-channel.cjs');

/** The sale is made in the v2 step window; every stored fact must stay the same. */
module.exports = { ...classic, slug: 'v2-multi', name: 'v2: ' + classic.name, run: (ctx) => classic.run({ ...ctx, design: 'v2' }) };
