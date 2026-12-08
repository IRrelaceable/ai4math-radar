import type { StaticDataset, ListEvent, SearchResult } from '@/types';
import type { DatabaseQuery, FeedQueryResult } from './publicDatabase';
import { feedEventGroups } from './feedEvents';
import { listSearchText, searchList } from './staticData';
import { facetIdsOf, type FacetKey } from './dimensions';
export type { DatabaseQuery, FeedQueryResult } from './publicDatabase';

/** Same grouped-record semantics as the former query store, on plain JSON. */
export function runDatasetQuery(data: StaticDataset, query: DatabaseQuery): StaticDataset | ListEvent[] | FeedQueryResult | SearchResult {
  if(query.kind==='dataset')return data;
  const q=query.q?.trim().toLowerCase() ?? '';
  if(query.kind==='records'||query.kind==='search') {
    const records=data.events.filter(e=>(!query.type||e.eventType===query.type)&&(!query.tier||e.sourceTier===query.tier)&&
      (!q||listSearchText(e).toLowerCase().includes(q)));
    return query.kind==='search'?searchList(records,data.topics,query.q??'',query.lang):records;
  }
  const groups=feedEventGroups(data.events).filter(({event,records})=>
    (!query.type||event.eventType===query.type)&&(!query.tier||event.sourceTier===query.tier)&&
    (!query.evidence||event.evidenceLevel===query.evidence)&&
    (!query.direction||event.direction===query.direction||event.direction==='both')&&
    (!q||records.some(e=>listSearchText(e).toLowerCase().includes(q)))&&
    records.some(e=>(!query.since||e.date>=query.since)&&(!query.year||e.date.startsWith(query.year))&&(!query.month||e.date.startsWith(query.month)))&&
    (query.facets??[]).every(f=>facetIdsOf(event.facets,f.key as FacetKey).includes(f.value))&&
    (['model','benchmark','dataset'] as const).every(key=>!query[key]||event[key]?.includes(query[key]!)));
  const total=groups.length, pageSize=Math.max(1,Math.min(100,Math.trunc(query.pageSize??30)||30));
  const totalPages=Math.max(1,Math.ceil(total/pageSize)),page=Math.min(totalPages,Math.max(1,Math.trunc(query.page??1)||1));
  return {events:groups.slice((page-1)*pageSize,page*pageSize).map(g=>g.event),total,totalPages,page};
}
