import { ResponseCacheService } from '../../../../common/response-cache.service';

/** Keys as the response cache interceptor builds them. */
const READS = {
  author: 'api:author:w1:GET:/cross-promotion-plans',
  member: 'api:member:w1:GET:/cross-promotion-plans?kind=OWN_CHANNELS',
  elsewhere: 'api:author:w2:GET:/cross-promotion-plans',
} as const;

type Reader = keyof typeof READS;

/**
 * Two members of workspace `w1` and a user of `w2` who have each read a list
 * and hold the answer in the response cache. `read()` repeats the three
 * requests and tells which were answered from the cache and which had to read
 * the records again.
 */
export async function cachedReads(cache = new ResponseCacheService()) {
  const ask = async (key: string) => {
    const mine = {};
    const got = await cache.getOrSet(key, 60_000, () => Promise.resolve(mine));
    return got === mine ? 'fresh' : 'cached';
  };
  const read = async () => {
    const answers = {} as Record<Reader, 'fresh' | 'cached'>;
    for (const who of Object.keys(READS) as Reader[]) {
      answers[who] = await ask(READS[who]);
    }
    return answers;
  };
  await read();
  return { cache, read };
}

export const STALE_FOR_WORKSPACE = {
  author: 'fresh',
  member: 'fresh',
  elsewhere: 'cached',
} as const;

export const ALL_CACHED = {
  author: 'cached',
  member: 'cached',
  elsewhere: 'cached',
} as const;
