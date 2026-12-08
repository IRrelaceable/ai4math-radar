import fs from 'node:fs';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { expect, it } from 'vitest';
import { exportPublicDatabase } from './db/exportPublic';
import { runPublicQuery, type FeedQueryResult } from './publicDatabase';
import { runDatasetQuery } from './datasetQuery';
import { feedEventGroups } from './feedEvents';
import { searchList, listSearchText, toListEvent } from './staticData';
import { events } from '@/data/seed/events';
import type { ListEvent, ResearchEvent, StaticDataset } from '@/types';

function list(slug: string, date: string, group: string, kind: 'initial' | 'followup', extra: Partial<ResearchEvent> = {}): ListEvent {
  const record: ResearchEvent = {...events[0], id: slug, slug, date, title: slug, summary: 'Lean theorem proof',
    significance: '', eventType: 'Research', direction: 'ai4math', evidenceLevel: 'E1', sourceTier: 'S0', model: ['Model A'],
    tracking: {eventId: group, kind, relation: kind === 'initial' ? 'independent' : 'same-event', matchedBy: 'seed'}, ...extra};
  return toListEvent(record, group, {cap: 'formal-proof', math: ['algebra']}, {eventId: group, count: 2});
}
it('runs bilingual search, grouped filtering and paging in browser SQLite with legacy semantics', async () => {
  const directory = path.resolve('.cache/public-sqlite-tests'); fs.mkdirSync(directory, {recursive: true});
  const out = fs.mkdtempSync(path.join(directory, 'site-'));
  const data: StaticDataset = {generatedAt: '2026-12-08', topics: [], events: [
    list('initial', '2026-11-01', 'group-a', 'initial'),
    list('followup', '2026-12-05', 'group-a', 'followup', {title: '独立核验的后续结果', summary: 'New audit evidence'}),
    list('other', '2026-12-01', 'group-b', 'initial', {eventType: 'People', sourceTier: 'S1', model: ['Model B'], direction: 'math4ai'}),
  ]};
  const filename = exportPublicDatabase([{lang: 'zh', dataset: data}, {lang: 'en', dataset: data}], out);
  const SQL = await initSqlJs(); const db = new SQL.Database(new Uint8Array(fs.readFileSync(path.join(out, filename))));
  try {
    for (const lang of ['zh','en'] as const) {
      expect(runPublicQuery(db, {kind: 'dataset', lang})).toEqual({...data, sourceStats: null});
      for (const q of ['', '核验', 'LEAN', 'Model B', "' OR 1=1 --", '%', '_']) {
        expect(runPublicQuery(db, {kind: 'search', lang, q})).toEqual(searchList(data.events, data.topics, q, lang));
        expect(runDatasetQuery(data,{kind:'search',lang,q})).toEqual(runPublicQuery(db,{kind:'search',lang,q}));
        for(const type of [undefined,'Research','People'])for(const options of [{},{since:'2026-12-01'},{month:'2026-11'},{evidence:'E1',model:'Model A'},
          {facets:[{key:'math',value:'algebra'}]}]){
          const query={kind:'feed' as const,lang,q,type,...options,page:999,pageSize:1};
          expect(runDatasetQuery(data,query)).toEqual(runPublicQuery(db,query));
        }
      }
      const grouped = feedEventGroups(data.events);
      const filtered = runPublicQuery(db, {kind: 'feed', lang, q: '核验', since: '2026-12-01', facets: [{key: 'math', value: 'algebra'}], page: 99, pageSize: 1}) as FeedQueryResult;
      expect(filtered).toMatchObject({total: 1, page: 1, totalPages: 1});
      expect(filtered.events).toEqual([grouped.find(g => g.event.slug === 'initial')!.event]);
      expect((runPublicQuery(db, {kind: 'feed', lang, type: 'People', model: 'Model B'}) as FeedQueryResult).events.map(e => e.slug)).toEqual(['other']);
      expect((runPublicQuery(db, {kind: 'feed', lang, direction: 'math4ai'}) as FeedQueryResult).total).toBe(1);
      expect((runPublicQuery(db, {kind: 'feed', lang, model: 'Model B', facets: [{key: 'cap', value: 'missing'}]}) as FeedQueryResult).total).toBe(0);
      expect(runPublicQuery(db, {kind: 'records', lang, q: '核验'})).toEqual(data.events.filter(e => listSearchText(e).toLowerCase().includes('核验')));
    }
    const tables = db.exec("SELECT name FROM sqlite_master WHERE type='table'")[0].values.flat();
    expect(tables.sort()).toEqual(['facets','feed','metadata','records']);
    expect(fs.readdirSync(out).some(file => file.endsWith('.json'))).toBe(false);
  } finally { db.close(); }
});
