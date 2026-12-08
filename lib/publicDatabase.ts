import type { Database, SqlValue } from 'sql.js';
import type { ListEvent, SearchResult, StaticDataset } from '@/types';
import type { Lang } from '@/lib/i18n/dict';
import { searchList } from '@/lib/staticData';

export interface DatabaseQuery {
  kind: 'dataset' | 'records' | 'feed' | 'search';
  lang: Lang;
  q?: string; type?: string; tier?: string; evidence?: string; direction?: string;
  since?: string; year?: string; month?: string;
  facets?: {key: string; value: string}[];
  model?: string; benchmark?: string; dataset?: string;
  page?: number; pageSize?: number;
}
export interface FeedQueryResult { events: ListEvent[]; total: number; page: number; totalPages: number }
function rows(db: Database, sql: string, params: SqlValue[] = []): Record<string, SqlValue>[] {
  const statement = db.prepare(sql);
  try { statement.bind(params); const out = []; while (statement.step()) out.push(statement.getAsObject()); return out; }
  finally { statement.free(); }
}
function objects<T>(db: Database, sql: string, params: SqlValue[] = []): T[] {
  return rows(db, sql, params).map(row => JSON.parse(String(row.payload)) as T);
}
export function runPublicQuery(db: Database, query: DatabaseQuery): StaticDataset | ListEvent[] | FeedQueryResult | SearchResult {
  const meta = <T>(key: string): T => objects<T>(db, 'SELECT payload FROM metadata WHERE lang=? AND key=?', [query.lang, key])[0];
  const params: SqlValue[] = [query.lang];
  const where = ['r.lang=?'];
  if (query.q?.trim()) { where.push('instr(r.search_text,?)>0'); params.push(query.q.trim().toLowerCase()); }
  if (query.type) { where.push('r.event_type=?'); params.push(query.type); }
  if (query.tier) { where.push('r.tier=?'); params.push(query.tier); }
  if (query.kind === 'dataset') return {
    generatedAt: meta<string>('generatedAt'), topics: meta('topics'), sourceStats: meta('sourceStats'),
    events: objects<ListEvent>(db, 'SELECT payload FROM records WHERE lang=? ORDER BY ordinal', [query.lang]),
  };
  if (query.kind === 'records' || query.kind === 'search') {
    const events = objects<ListEvent>(db, `SELECT r.payload FROM records r WHERE ${where.join(' AND ')} ORDER BY r.ordinal`, params);
    return query.kind === 'search' ? searchList(events, meta('topics'), query.q ?? '', query.lang) : events;
  }
  const filters = ['f.lang=?']; const values: SqlValue[] = [query.lang];
  for (const [key, column] of [['type','event_type'],['tier','tier'],['evidence','evidence']] as const) {
    if (query[key]) { filters.push(`f.${column}=?`); values.push(query[key]!); }
  }
  if (query.direction) { filters.push("(f.direction=? OR f.direction='both')"); values.push(query.direction); }
  if (query.q?.trim()) {
    filters.push('EXISTS(SELECT 1 FROM records m WHERE m.lang=f.lang AND m.group_id=f.group_id AND instr(m.search_text,?)>0)');
    values.push(query.q.trim().toLowerCase());
  }
  const dates: string[] = []; const dateValues: SqlValue[] = [];
  if (query.since) { dates.push('m.date>=?'); dateValues.push(query.since); }
  if (query.year) { dates.push('substr(m.date,1,4)=?'); dateValues.push(query.year); }
  if (query.month) { dates.push('substr(m.date,1,7)=?'); dateValues.push(query.month); }
  if (dates.length) { filters.push(`EXISTS(SELECT 1 FROM records m WHERE m.lang=f.lang AND m.group_id=f.group_id AND ${dates.join(' AND ')})`); values.push(...dateValues); }
  const facets = [...(query.facets ?? []), ...(['model','benchmark','dataset'] as const).flatMap(key => query[key] ? [{key, value: query[key]!}] : [])];
  for (const facet of facets) {
    filters.push('EXISTS(SELECT 1 FROM facets v WHERE v.lang=f.lang AND v.group_id=f.group_id AND v.facet_key=? AND v.value=?)');
    values.push(facet.key, facet.value);
  }
  const condition = filters.join(' AND ');
  const total = Number(rows(db, `SELECT COUNT(*) AS total FROM feed f WHERE ${condition}`, values)[0].total);
  const pageSize = Math.max(1, Math.min(200, Math.trunc(query.pageSize ?? 30) || 30));
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(totalPages, Math.max(1, Math.trunc(query.page ?? 1) || 1));
  const events = objects<ListEvent>(db, `SELECT json_patch(r.payload,f.patch) AS payload FROM feed f
    JOIN records r ON r.lang=f.lang AND r.slug=f.slug WHERE ${condition} ORDER BY f.ordinal LIMIT ? OFFSET ?`,
    [...values, pageSize, (page - 1) * pageSize]);
  return {events, total, page, totalPages};
}
