// Groshly custom-emoji glyphs: vector source of truth (100 x 100 canvas).
// Style: dark-green rounded tile, white outline glyph, lime accents (from the app icon).
// W = white stroke path, L = lime accent path, F = lime filled circle/shape.
const W = (d) =>
  `<path d="${d}" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`;
const L = (d, c = '#a8f13e') =>
  `<path d="${d}" fill="none" stroke="${c}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`;
const F = (x, y, r, c = '#a8f13e') =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
const circle = (r) =>
  `M${50 - r} 50a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

// [key, fallback emoji(s), svg body, accent override for the tile?]
export const GLYPHS = [
  // expenses
  [
    'food',
    '🍽️',
    W('M36 28v13a6 6 0 0 0 12 0V28M42 28v44') +
      W('M64 72V28c-7 4-10 13-10 22h10'),
  ],
  [
    'groceries',
    '🛒',
    W('M26 32h8l7 28h28l5-20H37') + F(44, 70, 4) + F(66, 70, 4),
  ],
  [
    'transport',
    '🚌',
    W('M30 34h40v30H30zM30 48h40') + F(39, 71, 4) + F(61, 71, 4),
  ],
  [
    'car',
    '🚗',
    W('M28 58l5-14h34l5 14v10H28zM28 58h44') + F(38, 68, 4) + F(62, 68, 4),
  ],
  [
    'fuel',
    '⛽',
    W('M36 72V30h22v42M32 72h30M58 42h6l4 6v16a4 4 0 0 1-8 0') + L('M42 40h10'),
  ],
  ['home', '🏠', W('M28 52L50 32l22 20M34 48v22h32V48') + L('M45 70V58h10v12')],
  [
    'utilities',
    '💡',
    W('M50 28a15 15 0 0 0-8 28v6h16v-6a15 15 0 0 0-8-28zM44 70h12') +
      L('M46 50l4 4 4-4'),
  ],
  [
    'health',
    '💊',
    W('M32 40h36v30H32zM43 40v-6h14v6') + L('M50 48v14M43 55h14'),
  ],
  [
    'subscriptions',
    '🔁',
    W('M64 38a18 18 0 0 0-30 6M36 62a18 18 0 0 0 30-6') +
      L('M34 34v10h10M66 66V56H56'),
  ],
  [
    'gifts',
    '🎁',
    W('M30 46h40v24H30zM28 38h44v8H28zM50 38v32') +
      L(
        'M50 38c-8 0-12-10-5-10 5 0 5 10 5 10zM50 38c8 0 12-10 5-10-5 0-5 10-5 10z',
      ),
  ],
  ['travel', '✈️', W('M28 56l44-22-12 32-10-10-8 8-2-12z') + L('M50 56l10-8')],
  [
    'education',
    '🎓',
    W('M24 44l26-12 26 12-26 12zM36 52v12c8 6 20 6 28 0V52') + L('M76 44v14'),
  ],
  [
    'entertainment',
    '🎮',
    W(
      'M30 46a8 8 0 0 1 8-8h24a8 8 0 0 1 8 8l3 18a6 6 0 0 1-10 3l-4-5H41l-4 5a6 6 0 0 1-10-3zM40 47v8M36 51h8',
    ) +
      F(60, 48, 3) +
      F(66, 54, 3),
  ],
  ['shopping', '🛍️', W('M32 40h36l3 32H29zM42 46v-6a8 8 0 0 1 16 0v6')],
  [
    'clothes',
    '👕',
    W('M38 30L24 40l6 10 6-4v26h28V46l6 4 6-10-14-10c-2 5-6 7-10 7s-8-2-10-7z'),
  ],
  [
    'coffee',
    '☕',
    W(
      'M30 42h30v20a10 10 0 0 1-10 10H40a10 10 0 0 1-10-10zM60 46h4a6 6 0 0 1 0 14h-4',
    ) + L('M38 30v6M48 30v6'),
  ],
  [
    'pets',
    '🐾',
    W('M50 56c-8 0-14 6-14 11 0 4 4 5 14 5s14-1 14-5c0-5-6-11-14-11z') +
      F(36, 46, 5) +
      F(45, 37, 5) +
      F(55, 37, 5) +
      F(64, 46, 5),
  ],
  ['phone', '📱', W('M38 28h24v44H38z') + L('M46 66h8')],
  [
    'internet',
    '🌐',
    W(`${circle(22)}M28 50h44M50 28c-10 12-10 32 0 44M50 28c10 12 10 32 0 44`),
  ],
  ['sport', '🏋️', W('M36 38v24M64 38v24M30 45v10M70 45v10') + L('M36 50h28')],
  [
    'insurance',
    '🛡️',
    W('M50 28l20 8v14c0 12-8 20-20 24-12-4-20-12-20-24V36z') +
      L('M42 50l6 6 10-12'),
  ],
  ['tax', '🧾', W('M36 28h28v44l-7-5-7 5-7-5-7 5z') + L('M44 41h12M44 52h12')],
  // income
  [
    'salary',
    '💼',
    W('M30 42h40v28H30zM43 42v-6h14v6M30 54h40') + L('M47 54h6v5h-6z'),
  ],
  ['freelance', '💻', W('M34 38h32v22H34zM28 66h44') + L('M44 49h12')],
  [
    'investments',
    '📈',
    W('M30 68V32M30 68h42') + L('M36 60l12-12 8 8 14-16M62 40h8v8'),
  ],
  ['dividends', '🪙', W(`${circle(20)}`) + L(circle(9))],
  ['bonus', '⭐', W('M50 28l7 15 16 2-12 11 3 16-14-8-14 8 3-16-12-11 16-2z')],
  ['refund', '↩️', W('M44 36L30 50l14 14M30 50h28a12 12 0 0 1 0 24H46')],
  // accounts and currencies
  ['wallet', '👛', W('M28 40h42v32H28zM28 40l30-8v8') + F(62, 56, 4)],
  ['card', '💳', W('M28 38h44v30H28zM28 48h44') + L('M36 60h10')],
  [
    'cash',
    '💵',
    W('M28 40h44v28H28z') +
      F(50, 54, 6) +
      F(36, 54, 2.5, '#fff') +
      F(64, 54, 2.5, '#fff'),
  ],
  ['bank', '🏦', W('M28 42l22-12 22 12zM34 48v16M50 48v16M66 48v16M28 72h44')],
  [
    'savings',
    '🐷',
    W(
      'M34 38c0-4 32-4 32 0s-32 4-32 0zM34 38v10c0 3 7 6 16 6s16-3 16-6V38M34 48v10c0 3 7 6 16 6s16-3 16-6V48',
    ),
  ],
  [
    'usd',
    '💲',
    W('M58 38c-2-4-14-5-16 2-2 8 18 4 16 14-2 7-14 6-17 1') +
      L('M50 30v8M50 62v8'),
  ],
  ['eur', '💶', W('M62 36a18 18 0 1 0 0 28') + L('M34 46h22M34 54h22')],
  [
    'uah',
    '💴',
    W('M60 38c-2-6-18-6-18 2 0 12 18 6 18 18 0 7-16 8-20 0') +
      L('M32 48h36M32 58h36'),
  ],
  // debts
  ['debt', '📥', W('M50 30v28M38 48l12 12 12-12') + L('M32 70h36')],
  ['lent', '📤', W('M50 60V32M38 44l12-12 12 12') + L('M32 70h36')],
  ['repaid', '🤝', W(circle(22)) + L('M40 50l8 8 14-16')],
  ['overdue', '⏰', W(circle(22)) + L('M50 38v14l9 6')],
  // goals
  ['goal', '🎯', W(`${circle(22)}${circle(11)}`) + F(50, 50, 4)],
  ['goal-done', '🏁', W('M34 72V30') + L('M34 32h30l-6 8 6 8H34')],
  [
    'growth',
    '🌱',
    W('M50 72V50M50 54c-14 0-18-10-18-16 12 0 18 4 18 16') +
      L('M50 50c0-10 6-14 18-14 0 8-4 16-18 14'),
  ],
  // statuses and actions
  ['success', '✅', W(circle(22)) + L('M40 51l8 8 14-16')],
  ['error', '❌', W(circle(22)) + L('M41 41l18 18M59 41L41 59', '#ff7a6b')],
  ['warning', '⚠️', W('M50 28l24 42H26z') + L('M50 44v10M50 62h.1', '#ffc83d')],
  [
    'pending',
    '⏳',
    W(
      'M38 30h24M38 70h24M38 30c0 12 12 16 12 20S38 58 38 70M62 30c0 12-12 16-12 20s12 8 12 20',
    ),
  ],
  ['add', '➕', W(circle(22)) + L('M50 40v20M40 50h20')],
  ['edit', '✏️', W('M30 70l4-14 26-26 10 10-26 26z') + L('M54 36l10 10')],
  [
    'delete',
    '🗑️',
    W('M32 38h36M42 38v-6h16v6M36 38l3 32h22l3-32') + L('M46 48v14M54 48v14'),
  ],
  // general
  [
    'welcome',
    '✨',
    W('M44 30l5 16 16 5-16 5-5 16-5-16-16-5 16-5z') + L('M68 28v12M62 34h12'),
  ],
  ['empty', '📭', W('M28 54l8-18h28l8 18v16H28zM28 54h14l3 6h10l3-6h14')],
  ['report', '📊', W('M30 70h40') + L('M36 62V48M48 62V38M60 62V52')],
  ['bell', '🔔', W('M36 62V48a14 14 0 0 1 28 0v14l4 6H32zM46 74h8')],
  [
    'lock',
    '🔒',
    W('M34 50h32v22H34zM40 50v-8a10 10 0 0 1 20 0v8') + F(50, 61, 3),
  ],
  [
    'settings',
    '⚙️',
    W(
      `${circle(18)}M50 26v8M50 66v8M26 50h8M66 50h8M33 33l6 6M61 61l6 6M67 33l-6 6M39 61l-6 6`,
    ) + F(50, 50, 5),
  ],
  ['tag', '🏷️', W('M30 50l22-22h20v20L50 70z') + F(62, 38, 4)],
  [
    'calendar',
    '📅',
    W('M30 33h40v38H30zM40 26v14M60 26v14M30 46h40') + L('M43 57h3M55 57h3'),
  ],
];

export const TILE = {
  top: '#0f7a5c',
  bottom: '#04402f',
  rim: 'rgba(255,255,255,0.28)',
};

export function glyphSvg(body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><defs><linearGradient id="t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${TILE.top}"/><stop offset="1" stop-color="${TILE.bottom}"/></linearGradient></defs><rect x="5" y="4" width="90" height="92" rx="24" fill="url(#t)"/><rect x="6.5" y="5.5" width="87" height="89" rx="22.5" fill="none" stroke="${TILE.rim}" stroke-width="2"/>${body}</svg>`;
}
