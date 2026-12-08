import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import initSqlJs from 'sql.js';
import { SeedStore } from '@/lib/db/seedStore';
import { getRadarDatabase, databasePath } from '@/lib/db/sqlite';
import { runPublicQuery, type FeedQueryResult, type DatabaseQuery } from '@/lib/publicDatabase';
import { feedEventGroups } from '@/lib/feedEvents';
import { searchList, listSearchText } from '@/lib/staticData';
import { facetIdsOf, type FacetKey } from '@/lib/dimensions';
import type { ResearchEvent, StaticDataset } from '@/types';

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ordered = (rows: ResearchEvent[]) => [...rows].sort((a,b) => a.slug.localeCompare(b.slug));
async function main() {
  const selected = getRadarDatabase(); if (!selected) throw new Error('SQLite audit requires SQLite mode');
  const db = selected; db.check();
  const after = await new SeedStore().listEvents();
  const baseline = process.argv.includes('--baseline');
  const legacyPresent = fs.existsSync('data/ingested/events.json');
  let baselineMatches: boolean | null = null;
  if (legacyPresent) {
    process.env.RADAR_STORAGE = 'json';
    const before = await new SeedStore().listEvents();
    process.env.RADAR_STORAGE = 'sqlite';
    baselineMatches = digest(ordered(before)) === digest(ordered(after));
  }
  if (baseline && baselineMatches !== true) throw new Error('Legacy migration baseline missing or differs from SQLite');
  const differences: string[] = []; let snapshots = 0;
  function inspect(directory: string) {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) inspect(file);
      else if (entry.name.endsWith('.json')) {
        const key = path.relative(path.resolve('data/ingested'), file).replace(/\\/g, '/');
        if (['events.json','custom-sources.json'].includes(key)) continue;
        const expected = JSON.parse(fs.readFileSync(file, 'utf8'));
        const actual = key === 'fingerprints.json'
          ? Object.fromEntries((db.connection.prepare('SELECT slug,fingerprint FROM fingerprints').all() as {slug:string;fingerprint:string}[]).map(r => [r.slug,r.fingerprint]))
          : db.readState(key);
        if (digest(expected) !== digest(actual)) differences.push(key);
        snapshots++;
      }
    }
  }
  if (legacyPresent) inspect(path.resolve('data/ingested'));
  if (baseline && differences.length) throw new Error(`Migrated state differs: ${differences.join(', ')}`);
  const version = fs.readFileSync('public/data/current.txt', 'utf8').trim();
  const SQL = await initSqlJs();
  const publicDB = new SQL.Database(new Uint8Array(fs.readFileSync(path.join('public/data', version))));
  const exportedDigest = publicDB.exec("SELECT payload FROM metadata WHERE lang='zh' AND key='archiveDigest'")[0]?.values[0]?.[0];
  if (exportedDigest !== JSON.stringify(digest(ordered(after)))) throw new Error('Public SQLite is stale; run npm run data before auditing');
  let queryChecks = 0;
  const sizes: Record<string,number> = {};
  try {
    for (const lang of ['zh','en'] as const) {
      const dataset = runPublicQuery(publicDB, {kind: 'dataset', lang}) as StaticDataset;
      sizes[lang] = dataset.events.length;
      for (const q of ['', 'Lean', '定理', 'OpenAI', '核验', '%', "' OR 1=1 --"]) {
        if (digest(runPublicQuery(publicDB, {kind: 'search', lang, q})) !== digest(searchList(dataset.events, dataset.topics, q, lang))) throw new Error(`Search mismatch: ${lang}/${q}`);
        queryChecks++;
        for (const type of [undefined, 'Research', 'People', 'Institutions', 'Funding', 'PolicyCommunity']) {
          for (const options of [{}, {since: '2026-11-01'}, {year: '2026', tier: 'S0'}, {model: 'GPT-4'}, {facets: [{key: 'math', value: 'algebra-number-theory'}]}]) {
            const request: DatabaseQuery = {kind: 'feed', lang, q, type, ...options, page: 2, pageSize: 7};
            const expected = feedEventGroups(dataset.events).filter(({event,records}) =>
              (!request.type || event.eventType === request.type) &&
              (!request.tier || event.sourceTier === request.tier) &&
              (!request.model || event.model?.includes(request.model)) &&
              (!request.facets || request.facets.every(f => facetIdsOf(event.facets, f.key as FacetKey).includes(f.value))) &&
              (!q || records.some(r => listSearchText(r).toLowerCase().includes(q.toLowerCase()))) &&
              records.some(r => (!request.since || r.date >= request.since) && (!request.year || r.date.startsWith(request.year)))
            ).map(g => g.event);
            const actual = runPublicQuery(publicDB, request) as FeedQueryResult;
            const totalPages = Math.max(1, Math.ceil(expected.length / 7)), page = Math.min(2, totalPages);
            if (actual.total !== expected.length || actual.page !== page || digest(actual.events) !== digest(expected.slice((page-1)*7,page*7))) throw new Error(`Feed query mismatch: ${JSON.stringify(request)}`);
            queryChecks++;
          }
        }
      }
    }
  } finally { publicDB.close(); }
  const report = {checkedAt: new Date().toISOString(), records: after.length, ingested: db.records('ingested').length,
    stateSnapshotsCompared: snapshots, queryChecks, publicRecords: sizes, databaseBytes: fs.statSync(databasePath()).size,
    publicBytes: fs.statSync(path.join('public/data', version)).size,
    downloadBytes: fs.statSync(path.join('public/data', `${version}.gz`)).size,
    baselineMatches, legacyStateDifferences: differences.length,
    result: baselineMatches && !differences.length ? 'identical' : 'query-parity-passed'};
  fs.mkdirSync('.cache', {recursive: true}); fs.writeFileSync('.cache/sqlite-migration-audit.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
