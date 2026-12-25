import type { Event, Slot } from "./calendar-data";

type Release = { day: string; group: Event[] };
type Tile = {
  column: number; end: number; time: string;
  releases: Release[]; slots: Slot[]; regular?: boolean;
};

/** Keep the original groups for opening and moving one release at a time.
 * A gap or a week boundary breaks the strip. A title never identifies a booking. */
export function calendarWeek(days: { day: string; groups: Event[][]; slots: Slot[] }[], summarizePosts: boolean) {
  const tiles: Tile[] = [];
  const previous = new Map<string, Tile>();
  days.forEach(({day,groups,slots},column)=>{
    const times = new Map<string,Slot[]>();
    for (const slot of slots) {
      const row = times.get(slot.scheduledAt) ?? [];
      row.push(slot);
      times.set(slot.scheduledAt,row);
    }
    for (const row of times.values())
      tiles.push({column,end:column,time:row[0].time,slots:row,releases:[]});
    const posts: Event[] = [];
    for (const group of groups) {
      const first = group[0];
      if (summarizePosts && first.kind==="CONTENT") { posts.push(...group); continue; }
      const key = first.kind==="AD" && first.adSaleId ? "ad:"+first.adSaleId :
        first.kind==="VP" && first.crossPromotionPlanId ? "vp:"+first.crossPromotionPlanId : undefined;
      const prior = key && previous.get(key);
      if (prior && (prior.end===column-1 || (prior.end===column && (first.kind==="AD" ||
        prior.releases.at(-1)?.group[0].publicationId===first.publicationId)))) {
        prior.end=column;
        prior.releases.push({day,group});
      } else {
        const tile = {column,end:column,time:first.time,releases:[{day,group}],slots:[]};
        tiles.push(tile);
        if (key) previous.set(key,tile);
      }
    }
    if (posts.length) tiles.push({column,end:column,time:"24:00",releases:[{day,group:posts}],slots:[],regular:true});
  });
  // Each day packs independently until a strip needs the same row across several days.
  const next = days.map(()=>2);
  return tiles.sort((a,b)=>a.time.localeCompare(b.time)).map(tile=>{
    const row = Math.max(...next.slice(tile.column,tile.end+1));
    next.fill(row+1,tile.column,tile.end+1);
    return {...tile,row};
  });
}
