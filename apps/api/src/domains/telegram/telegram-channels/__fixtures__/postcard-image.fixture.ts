import sharp from 'sharp';

/** A synthetic postcard: gradient background, texture and a sharp-edged subject. */
export function postcard({
  quality = 87,
  background = '#2456a8',
  badge = false,
  width = 960,
} = {}) {
  const lines = Array.from(
    { length: 30 },
    (_, i) =>
      `<path d="M0 ${i * 42} Q480 ${i * 42 - 90} 960 ${i * 42}" stroke="#ffd" stroke-opacity=".5" fill="none" stroke-width="3"/>`,
  ).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="1200">
    <defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${background}"/><stop offset="1" stop-color="#f0a040"/></linearGradient></defs>
    <rect width="960" height="1200" fill="url(#g)"/>${lines}
    <circle cx="480" cy="600" r="240" fill="#b03050"/>
    ${badge ? '<rect x="700" y="80" width="60" height="60" fill="#00d020"/>' : ''}
  </svg>`;
  return sharp(Buffer.from(svg)).resize(width).jpeg({ quality }).toBuffer();
}
