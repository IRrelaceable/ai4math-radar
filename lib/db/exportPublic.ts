import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { gzipSync } from 'node:zlib';
import { FACET_KEYS, facetIdsOf } from '@/lib/dimensions';
import { feedEventGroups } from '@/lib/feedEvents';
import { listSearchText } from '@/lib/staticData';
import type { StaticDataset } from '@/types';
import type { Lang } from '@/lib/i18n/dict';

export function exportPublicDatabase(datasets: {lang: Lang; dataset: StaticDataset}[], directory = path.resolve('public/data'), archiveDigest?: string): string {
  fs.mkdirSync(directory, {recursive: true});
  const temporary = path.join(directory, `site-${randomUUID()}.tmp`);
  const db = new Database(temporary);
  try {
    db.exec(`CREATE TABLE metadata(lang TEXT,key TEXT,payload TEXT NOT NULL,PRIMARY KEY(lang,key));
      CREATE TABLE records(lang TEXT,slug TEXT,group_id TEXT,event_type TEXT,tier TEXT,date TEXT,
        search_text TEXT,payload TEXT NOT NULL,ordinal INTEGER,PRIMARY KEY(lang,slug));
      CREATE TABLE feed(lang TEXT,group_id TEXT,slug TEXT,event_type TEXT,tier TEXT,evidence TEXT,
        direction TEXT,patch TEXT,ordinal INTEGER,PRIMARY KEY(lang,group_id));
      CREATE TABLE facets(lang TEXT,group_id TEXT,facet_key TEXT,value TEXT,PRIMARY KEY(lang,group_id,facet_key,value));
      CREATE INDEX record_group ON records(lang,group_id);
      CREATE INDEX record_date ON records(lang,date);
      CREATE INDEX facet_value ON facets(lang,facet_key,value,group_id);
      PRAGMA user_version=1;`);
    db.transaction(() => {
      for (const {lang, dataset} of datasets) {
        if (archiveDigest) db.prepare('INSERT INTO metadata VALUES (?,?,?)').run(lang, 'archiveDigest', JSON.stringify(archiveDigest));
        for (const key of ['generatedAt','topics','sourceStats'] as const) db.prepare('INSERT INTO metadata VALUES (?,?,?)').run(lang, key, JSON.stringify(dataset[key] ?? null));
        dataset.events.forEach((record, ordinal) => db.prepare('INSERT INTO records VALUES (?,?,?,?,?,?,?,?,?)').run(lang,
          record.slug, record.trackingSummary.eventId, record.eventType ?? null, record.sourceTier ?? null,
          record.date, listSearchText(record).toLowerCase(), JSON.stringify(record), ordinal));
        feedEventGroups(dataset.events).forEach(({event}, ordinal) => {
          const group = event.trackingSummary.eventId;
          db.prepare('INSERT INTO feed VALUES (?,?,?,?,?,?,?,?,?)').run(lang, group, event.slug,
            event.eventType ?? null, event.sourceTier ?? null, event.evidenceLevel ?? null, event.direction ?? null,
            JSON.stringify(event.latestUpdate ? {latestUpdate: event.latestUpdate} : {}), ordinal);
          const facets = [...FACET_KEYS.flatMap(key => facetIdsOf(event.facets, key).map(value => ({key, value}))),
            ...(['model','benchmark','dataset'] as const).flatMap(key => (event[key] ?? []).map(value => ({key, value})))];
          for (const {key,value} of facets) db.prepare('INSERT OR IGNORE INTO facets VALUES (?,?,?,?)').run(lang, group, key, value);
        });
      }
    })();
    if (db.pragma('integrity_check', {simple: true}) !== 'ok') throw new Error('Public database failed validation');
  } finally { db.close(); }
  const hash = createHash('sha256').update(fs.readFileSync(temporary)).digest('hex').slice(0, 20);
  const filename = `site-${hash}.sqlite`, destination = path.join(directory, filename);
  if (fs.existsSync(destination)) fs.unlinkSync(temporary); else fs.renameSync(temporary, destination);
  fs.writeFileSync(`${destination}.gz`, gzipSync(fs.readFileSync(destination), {level: 9}));
  const pointer = path.join(directory, 'current.txt');
  const pointerTemp = `${pointer}.${randomUUID()}.tmp`;
  fs.writeFileSync(pointerTemp, filename); fs.renameSync(pointerTemp, pointer);
  // Only generated files in this exact public directory are retired.
  for (const name of fs.readdirSync(directory)) {
    if ((/^site-[a-f0-9]{20}\.sqlite(?:\.gz)?$/.test(name) && name !== filename && name !== `${filename}.gz`) || /^(zh|en)\.json$/.test(name)) fs.unlinkSync(path.join(directory, name));
  }
  const vendor = path.resolve('public/sqlite'); fs.mkdirSync(vendor, {recursive: true});
  for (const name of ['sql-wasm.js','sql-wasm.wasm']) fs.copyFileSync(path.join(path.dirname(require.resolve('sql.js')), name), path.join(vendor, name));
  fs.copyFileSync(path.resolve(path.dirname(require.resolve('sql.js')), '../LICENSE'), path.join(vendor, 'LICENSE.txt'));
  return filename;
}
