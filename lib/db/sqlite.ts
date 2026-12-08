import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import type Database from 'better-sqlite3';
import { jsonTransaction } from './jsonFiles';
import type { ResearchEvent } from '@/types';
import { canonicalRecordUrl } from '@/lib/recordIdentity';
import { isCuratedRecord, supplementRecord } from '@/lib/curatedRecord';

export const SCHEMA_VERSION = 1;
export function databasePath(): string {
  return path.resolve(process.env.RADAR_DB_PATH ?? 'data/runtime/tracker.sqlite');
}

/** Source identity is deliberately version-sensitive. References do not own identities. */
export function recordIdentity(event: ResearchEvent): string {
  if (event.id.startsWith('evt_watch_')) return `watch:${event.slug}`;
  return event.sourceUrl ? canonicalRecordUrl(event.sourceUrl) : `record:${event.id}`;
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

export class RadarDatabase {
  readonly connection: Database.Database;
  constructor(readonly file: string, create = false) {
    // SQLite remains an explicit local migration/inspection tool only.
    const Database = require('better-sqlite3') as typeof import('better-sqlite3');
    if (create) fs.mkdirSync(path.dirname(file), { recursive: true });
    this.connection = new Database(file, { fileMustExist: !create });
    this.connection.pragma('foreign_keys = ON');
    this.connection.pragma('busy_timeout = 5000');
    if (create) {
      this.connection.exec(`
        CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS records (
          layer TEXT NOT NULL CHECK(layer IN ('seed','ingested')), slug TEXT NOT NULL,
          record_id TEXT NOT NULL, event_id TEXT, identity_key TEXT NOT NULL,
          payload TEXT NOT NULL CHECK(json_valid(payload)), content_hash TEXT NOT NULL, ordinal INTEGER NOT NULL,
          PRIMARY KEY(layer, slug)
        );
        CREATE INDEX IF NOT EXISTS record_identity ON records(layer, identity_key);
        CREATE INDEX IF NOT EXISTS record_event ON records(event_id);
        CREATE TABLE IF NOT EXISTS record_history (
          sequence INTEGER PRIMARY KEY, layer TEXT NOT NULL, slug TEXT NOT NULL,
          changed_at TEXT NOT NULL, payload TEXT NOT NULL, content_hash TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS fingerprints (slug TEXT PRIMARY KEY, fingerprint TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS state (
          key TEXT PRIMARY KEY, payload BLOB NOT NULL, content_hash TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS collection_items (
          kind TEXT NOT NULL, bucket TEXT NOT NULL, item_key TEXT NOT NULL,
          payload BLOB NOT NULL, content_hash TEXT NOT NULL, ordinal INTEGER NOT NULL,
          status TEXT, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT,
          PRIMARY KEY(kind,bucket,item_key)
        );
        CREATE INDEX IF NOT EXISTS collection_retries ON collection_items(kind,status,next_attempt_at);
      `);
      this.connection.prepare('INSERT OR IGNORE INTO metadata VALUES (?,?)').run('schema_version', String(SCHEMA_VERSION));
      this.connection.prepare('INSERT OR IGNORE INTO metadata VALUES (?,?)').run('revision', '0');
    }
    const version = this.connection.prepare('SELECT value FROM metadata WHERE key=?').get('schema_version') as {value: string} | undefined;
    if (Number(version?.value) !== SCHEMA_VERSION) { this.close(); throw new Error('Unsupported SQLite schema; run the explicit database migration'); }
    if (!create && this.connection.prepare("SELECT value FROM metadata WHERE key='migration_complete'").get() === undefined) {
      this.close(); throw new Error('SQLite migration is incomplete; refusing to use an empty or partial archive');
    }
  }
  transaction<T>(fn: () => T): T { return this.connection.transaction(fn)(); }
  revision(): number {
    return Number((this.connection.prepare("SELECT value FROM metadata WHERE key='revision'").get() as {value: string}).value);
  }
  touch(): void { this.connection.prepare("UPDATE metadata SET value=CAST(value AS INTEGER)+1 WHERE key='revision'").run(); }
  records(layer: 'seed' | 'ingested'): ResearchEvent[] {
    return (this.connection.prepare('SELECT payload FROM records WHERE layer=? ORDER BY ordinal').all(layer) as {payload: string}[])
      .map(({payload}) => JSON.parse(payload));
  }
  putRecords(incoming: ResearchEvent[], layer: 'seed' | 'ingested' = 'ingested', importing = false) {
    return this.transaction(() => {
      let added = 0, updated = 0, skipped = 0;
      for (const event of incoming) {
        const identity = recordIdentity(event);
        let previous = this.connection.prepare('SELECT payload,content_hash FROM records WHERE layer=? AND slug=?').get(layer, event.slug) as {payload: string; content_hash: string} | undefined;
        if (!previous && !importing) {
          const same = this.connection.prepare('SELECT payload,content_hash FROM records WHERE layer=? AND identity_key=?').all(layer, identity) as {payload: string; content_hash: string}[];
          if (same.length === 1) previous = same[0];
          if (same.length > 1) throw new Error(`Ambiguous source identity: ${event.sourceUrl}`);
        }
        const old: ResearchEvent | undefined = previous && JSON.parse(previous.payload);
        let protectedSeed: ResearchEvent | undefined;
        if (layer === 'ingested' && !importing && event.provenance !== 'curated') {
          const seed = this.connection.prepare("SELECT payload FROM records WHERE layer='seed' AND slug=?").get(event.slug) as {payload: string} | undefined;
          const curated: ResearchEvent | undefined = seed && JSON.parse(seed.payload);
          if (curated && isCuratedRecord(curated)) {
            if (recordIdentity(curated) !== identity) throw new Error(`Automated source conflicts with curated slug: ${event.slug}`);
            const existingEvidence = old ? supplementRecord(curated, old) : curated;
            protectedSeed = supplementRecord(existingEvidence, event);
          }
        }
        // Automated refreshes may attach evidence, but cannot replace curated prose.
        const next = protectedSeed ?? (old && isCuratedRecord(old) && event.provenance === 'automated'
          ? supplementRecord(old, event)
          : { ...event, ...(old ? {id: old.id, slug: old.slug, createdAt: old.createdAt} : {}) });
        const {updatedAt: _time, lastSyncedAt: _sync, ...content} = next;
        const hash = createHash('sha256').update(stable(content)).digest('hex');
        if (previous?.content_hash === hash) { skipped++; continue; }
        if (previous) {
          this.connection.prepare('INSERT INTO record_history(layer,slug,changed_at,payload,content_hash) VALUES (?,?,?,?,?)')
            .run(layer, next.slug, new Date().toISOString(), previous.payload, previous.content_hash);
          updated++;
        } else added++;
        const {ordinal} = this.connection.prepare('SELECT COALESCE(MAX(ordinal),-1)+1 AS ordinal FROM records WHERE layer=?').get(layer) as {ordinal: number};
        this.connection.prepare(`INSERT INTO records VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(layer,slug) DO UPDATE SET
          record_id=excluded.record_id,event_id=excluded.event_id,identity_key=excluded.identity_key,
          payload=excluded.payload,content_hash=excluded.content_hash`).run(layer, next.slug, next.id,
            next.tracking?.eventId ?? null, recordIdentity(next), JSON.stringify(next), hash, ordinal);
      }
      if (added || updated) this.touch();
      const {total} = this.connection.prepare('SELECT COUNT(*) AS total FROM records WHERE layer=?').get(layer) as {total: number};
      return {added, updated, skipped, total};
    });
  }
  readState<T>(key: string): T | undefined {
    const collection = collectionOf(key);
    if (collection) {
      const rows = this.connection.prepare('SELECT item_key,payload FROM collection_items WHERE kind=? AND bucket=? ORDER BY ordinal')
        .all(collection.kind, collection.bucket) as {item_key: string; payload: Buffer}[];
      return (collection.map ? Object.fromEntries(rows.map(row => [row.item_key, JSON.parse(gunzipSync(row.payload).toString('utf8'))]))
        : rows.map(row => JSON.parse(gunzipSync(row.payload).toString('utf8')))) as T;
    }
    const row = this.connection.prepare('SELECT payload FROM state WHERE key=?').get(key) as {payload: Buffer} | undefined;
    return row ? JSON.parse(gunzipSync(row.payload).toString('utf8')) as T : undefined;
  }
  /** Repair imported cross-layer collisions; old payloads remain in record_history. */
  repairCuratedOverlays(): {repaired: string[]; conflicts: string[]} {
    return this.transaction(() => {
      const repaired: string[] = [], conflicts: string[] = [];
      const collisions = this.connection.prepare(`SELECT i.payload AS incoming,s.payload AS seed FROM records i
        JOIN records s ON s.layer='seed' AND s.slug=i.slug WHERE i.layer='ingested'`).all() as {incoming: string;seed: string}[];
      for (const row of collisions) {
        const incoming: ResearchEvent = JSON.parse(row.incoming), seed: ResearchEvent = JSON.parse(row.seed);
        if (!isCuratedRecord(seed) || incoming.provenance === 'curated') continue;
        if (recordIdentity(seed) !== recordIdentity(incoming)) { conflicts.push(incoming.slug); continue; }
        if (this.putRecords([incoming]).updated) repaired.push(incoming.slug);
      }
      return {repaired, conflicts};
    });
  }
  /** Remove a reviewed false positive from the active archive, preserving its
   * payload and reason for inspection. Curated records require editorial work. */
  excludeIngestedRecord(slug: string, reason: string): boolean {
    if (!reason.trim()) throw new Error('An exclusion reason is required');
    return this.transaction(() => {
      const row = this.connection.prepare("SELECT payload,content_hash FROM records WHERE layer='ingested' AND slug=?").get(slug) as {payload:string;content_hash:string} | undefined;
      if (!row) return false;
      const record: ResearchEvent = JSON.parse(row.payload);
      if (isCuratedRecord(record)) throw new Error('Cannot automatically exclude a curated record');
      const excludedAt = new Date().toISOString();
      this.writeState(`excluded-records/${slug}.json`, {record, reason, excludedAt});
      this.connection.prepare('INSERT INTO record_history(layer,slug,changed_at,payload,content_hash) VALUES (?,?,?,?,?)')
        .run('ingested', slug, excludedAt, row.payload, row.content_hash);
      this.connection.prepare("DELETE FROM records WHERE layer='ingested' AND slug=?").run(slug);
      this.touch();
      return true;
    });
  }
  writeState(key: string, value: unknown): void {
    const collection = collectionOf(key);
    if (collection) {
      this.transaction(() => {
        const entries = collection.map ? Object.entries(value as Record<string, unknown>)
          : (value as {key?: string; event?: {slug: string}}[]).map(item => [item.key ?? item.event?.slug, item] as const);
        const retained = new Set<string>(); let changed = false;
        entries.forEach(([itemKey, item], ordinal) => {
          if (!itemKey || retained.has(itemKey)) throw new Error(`Invalid or duplicate ${collection.kind} key`);
          retained.add(itemKey);
          const text = JSON.stringify(item), hash = createHash('sha256').update(text).digest('hex');
          const previous = this.connection.prepare('SELECT content_hash FROM collection_items WHERE kind=? AND bucket=? AND item_key=?')
            .get(collection.kind, collection.bucket, itemKey) as {content_hash: string} | undefined;
          if (previous?.content_hash === hash) return;
          const metadata = item as {handled?: boolean; status?: string; attempts?: number; nextAttemptAt?: string};
          this.connection.prepare(`INSERT INTO collection_items VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(kind,bucket,item_key)
            DO UPDATE SET payload=excluded.payload,content_hash=excluded.content_hash,ordinal=excluded.ordinal,
            status=excluded.status,attempts=excluded.attempts,next_attempt_at=excluded.next_attempt_at`)
            .run(collection.kind, collection.bucket, itemKey, gzipSync(text), hash, ordinal,
              metadata.handled ? 'handled' : metadata.status ?? 'pending', metadata.attempts ?? 0, metadata.nextAttemptAt ?? null);
          changed = true;
        });
        for (const row of this.connection.prepare('SELECT item_key FROM collection_items WHERE kind=? AND bucket=?').all(collection.kind, collection.bucket) as {item_key: string}[]) {
          if (!retained.has(row.item_key)) { this.connection.prepare('DELETE FROM collection_items WHERE kind=? AND bucket=? AND item_key=?').run(collection.kind, collection.bucket, row.item_key); changed = true; }
        }
        if (changed) this.touch();
      });
      return;
    }
    const text = JSON.stringify(value);
    const hash = createHash('sha256').update(text).digest('hex');
    this.transaction(() => {
      const changed = this.connection.prepare(`INSERT INTO state VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET
        payload=excluded.payload,content_hash=excluded.content_hash WHERE state.content_hash<>excluded.content_hash`)
        .run(key, gzipSync(text), hash).changes;
      if (changed) this.touch();
    });
  }
  removeState(key: string): void {
    const collection = collectionOf(key);
    if (collection) { this.transaction(() => { if (this.connection.prepare('DELETE FROM collection_items WHERE kind=? AND bucket=?').run(collection.kind, collection.bucket).changes) this.touch(); }); return; }
    this.transaction(() => { if (this.connection.prepare('DELETE FROM state WHERE key=?').run(key).changes) this.touch(); });
  }
  stateKeys(prefix = ''): string[] {
    const keys = (this.connection.prepare('SELECT key FROM state WHERE substr(key,1,?)=? ORDER BY key').all(prefix.length, prefix) as {key: string}[]).map(r => r.key);
    for (const row of this.connection.prepare('SELECT DISTINCT kind,bucket FROM collection_items').all() as {kind: string; bucket: string}[]) {
      const key = row.kind === 'material' ? `materials/source-${row.bucket}.json` :
        ({source: 'source-status.json', watch: 'watch-state.json', translation: 'pending-zh.json', relation: 'pending-relations.json'} as Record<string,string>)[row.kind];
      if (key?.startsWith(prefix)) keys.push(key);
    }
    return [...new Set(keys)].sort();
  }
  /** Explicit migration from the first checkpoint layout; never run on a read path. */
  upgradeCollections(): void {
    this.connection.exec(`CREATE TABLE IF NOT EXISTS collection_items (
      kind TEXT NOT NULL,bucket TEXT NOT NULL,item_key TEXT NOT NULL,payload BLOB NOT NULL,
      content_hash TEXT NOT NULL,ordinal INTEGER NOT NULL,status TEXT,attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT,PRIMARY KEY(kind,bucket,item_key));
      CREATE INDEX IF NOT EXISTS collection_retries ON collection_items(kind,status,next_attempt_at);`);
    this.transaction(() => {
      let identitiesChanged = false;
      for (const row of this.connection.prepare('SELECT layer,slug,identity_key,payload FROM records').all() as {layer: string;slug: string;identity_key: string;payload: string}[]) {
        const identity = recordIdentity(JSON.parse(row.payload));
        if (identity !== row.identity_key) { this.connection.prepare('UPDATE records SET identity_key=? WHERE layer=? AND slug=?').run(identity, row.layer, row.slug); identitiesChanged = true; }
      }
      if (identitiesChanged) this.touch();
      for (const row of this.connection.prepare('SELECT key,payload FROM state').all() as {key: string;payload: Buffer}[]) {
        if (!collectionOf(row.key)) continue;
        this.writeState(row.key, JSON.parse(gunzipSync(row.payload).toString('utf8')));
        this.connection.prepare('DELETE FROM state WHERE key=?').run(row.key);
      }
    });
  }
  check(): void {
    if (this.connection.pragma('integrity_check', {simple: true}) !== 'ok') throw new Error('SQLite integrity check failed');
    if ((this.connection.pragma('foreign_key_check') as unknown[]).length) throw new Error('SQLite foreign key check failed');
  }
  close(): void { this.connection.close(); }
}

function collectionOf(key: string): {kind: string; bucket: string; map: boolean} | undefined {
  const material = /^materials\/source-(.*)\.json$/.exec(key);
  if (material) return {kind: 'material', bucket: material[1], map: false};
  const kind = ({'source-status.json': 'source', 'watch-state.json': 'watch', 'pending-zh.json': 'translation', 'pending-relations.json': 'relation'} as Record<string,string>)[key];
  return kind ? {kind, bucket: '', map: kind === 'source' || kind === 'watch'} : undefined;
}

const opened = new Map<string, RadarDatabase>();
export function getRadarDatabase(): RadarDatabase | undefined {
  if (process.env.RADAR_STORAGE !== 'sqlite') return undefined;
  const file = databasePath();
  if (!fs.existsSync(file)) {
    if (process.env.RADAR_STORAGE === 'sqlite' || process.env.RADAR_DB_PATH) throw new Error(`SQLite archive missing: ${file}. Restore a checkpoint or run npm run db:migrate.`);
    throw new Error(`SQLite archive missing: ${file}. Run npm run db:migrate or restore a checkpoint.`);
  }
  let db = opened.get(file);
  if (!db) { db = new RadarDatabase(file); opened.set(file, db); }
  return db;
}
export function withStorageTransaction<T>(fn: () => T): T { const db = getRadarDatabase(); return db ? db.transaction(fn) : jsonTransaction(fn); }
