import sharp from 'sharp';
import { parseTelegramAiPostingJson } from './telegram-ai-posting-json';

/** Added to every generation prompt, so fewer pictures have to be rejected. */
export const telegramAiPostingAnatomyRule =
  'Anatomy must be flawless in every style: each person has exactly two arms, two hands and two legs, with natural five-fingered hands. No extra, missing, merged or floating limbs, faces or objects. Prefer simple poses with few visible hands.';

/**
 * Calibrated on real channel pictures (tasks/9803): a stricter wording rejected ten of twelve ordinary
 * illustrations for stylised fingers, this one caught the three-handed man and passed the other eleven.
 */
export const telegramAiPostingDefectInstruction = [
  'You are a quality inspector of generated or downloaded pictures for a magazine.',
  'Report only obvious defects that an ordinary reader would notice at a glance on a phone and call AI slop, whatever the art style.',
  'First list every single person and animal, one entry each; trace every visible hand and arm back to a shoulder and count them.',
  'Defects: a third hand or extra arm or leg; a limb or hand that belongs to nobody or is detached; clearly more or fewer than five fingers on a fully visible open hand; a distorted, duplicated or melted face or eyes; bodies or objects fused into each other or physically impossible by mistake; garbled lettering.',
  'NOT defects: simplified, small or soft hands typical of illustration, watercolor, collage or line art; fingers hidden, overlapping or curled in a natural grip; open or minimal outlines in line drawings; a deliberate surreal idea; style, mood or topic.',
  'In reply return one JSON object only: {"people":[{"who":"","arms":0,"hands":0}],"defects":["short description"]}.',
  'Use {"defects":[]} when nothing obvious is wrong.',
].join(' ');

/** Pictures are judged at a size where fingers are still visible. */
export function telegramAiPostingDefectImage(bytes: Buffer) {
  return sharp(bytes, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize({
      width: 1024,
      height: 1024,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 90 })
    .toBuffer();
}

/** An animation is stored whole, while the inspector would see its first frame only. */
export async function telegramAiPostingAnimated(bytes: Buffer) {
  // sharp reports no pages for an animated PNG; its animation control chunk gives it away.
  if (bytes.subarray(0, 4).toString('latin1') === '\x89PNG' && bytes.includes('acTL'))
    return true;
  return ((await sharp(bytes, { limitInputPixels: 40_000_000 }).metadata()).pages ?? 1) > 1;
}

/** `null` means the answer is unusable: the picture was not checked and must not be used. */
export function parseTelegramAiPostingDefects(reply: unknown): string[] | null {
  if (typeof reply !== 'string') return null;
  const verdict = parseTelegramAiPostingJson(reply);
  const defects: unknown = verdict?.defects;
  if (!Array.isArray(defects)) return null;
  // A model can count a third hand and still approve: its own counts overrule the verdict.
  const people: unknown[] = Array.isArray(verdict?.people) ? verdict.people : [];
  const counts = people.map((person) => (person ?? {}) as Record<string, unknown>);
  const unreadable = counts.some(({ arms, hands }) =>
    [arms, hands].some((count) => count !== undefined && !Number.isFinite(Number(count))),
  );
  if (unreadable) return null;
  const miscounted = counts.flatMap(({ who, arms, hands }) => {
    return Number(arms) > 2 || Number(hands) > 2
      ? [`${String(who || 'a figure').slice(0, 60)} has more than two arms or hands`]
      : [];
  });
  return [...defects.map((item) => String(item).slice(0, 160)), ...miscounted];
}
