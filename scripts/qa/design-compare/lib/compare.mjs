import { countDiffPixels } from './pixels.mjs';

/** Shoots until two pictures in a row are identical; a page that never rests is an error. */
export async function settle(shoot, { delayMs = 500, attempts = 20 } = {}) {
  let previous = await shoot();
  for (let attempt = 1; attempt < attempts; attempt++) {
    await new Promise((done) => setTimeout(done, delayMs));
    const next = await shoot();
    if (countDiffPixels(previous, next) === 0) return next;
    previous = next;
  }
  throw new Error('page did not stop changing after ' + attempts + ' shots');
}

/**
 * Compares `main` with `branch` for every page and width. A mismatch is shot
 * again on both sides, so only a repeatable difference is reported.
 */
export async function comparePages({ pages, widths, capture, retakes = 2, onResult = () => {} }) {
  const results = [];
  for (const page of pages) {
    for (const width of widths) {
      let result;
      for (let attempt = 0; attempt <= retakes; attempt++) {
        try {
          const [main, branch] = [await capture('main', page, width), await capture('branch', page, width)];
          result = { path: page.path, width, diffPixels: countDiffPixels(main, branch), main, branch };
        } catch (error) {
          result = { path: page.path, width, error: String(error.message).split('\n')[0] };
        }
        if (result.diffPixels === 0) break;
      }
      onResult(result, page);
      const { main, branch, ...summary } = result;
      results.push(summary);
    }
  }
  return results;
}

/**
 * Returns a wait for "no request in flight". `networkidle` never happens here:
 * the notification event stream stays open on every signed-in page.
 */
export function trackRequests(tab, { quietMs = 500, stepMs = 100, timeoutMs = 15000 } = {}) {
  const open = new Set();
  tab.on('request', (request) => { if (!request.url().endsWith('/events/stream')) open.add(request); });
  for (const event of ['requestfinished', 'requestfailed']) tab.on(event, (request) => open.delete(request));
  return async () => {
    const deadline = Date.now() + timeoutMs;
    for (let quiet = 0; quiet < quietMs && Date.now() < deadline; quiet = open.size ? 0 : quiet + stepMs) {
      await new Promise((done) => setTimeout(done, stepMs));
    }
  };
}
