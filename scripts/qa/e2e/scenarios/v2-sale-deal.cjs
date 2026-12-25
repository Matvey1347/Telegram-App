const classic = require('./deal-transaction.cjs');

/** The sale is made in the v2 step window; every stored fact must stay the same. */
module.exports = { ...classic, slug: 'v2-deal', name: 'v2: ' + classic.name, run: (ctx) => classic.run({ ...ctx, design: 'v2' }) };
