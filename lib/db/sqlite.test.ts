import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { RadarDatabase, recordIdentity, getRadarDatabase } from './sqlite';
import { events } from '@/data/seed/events';
import type { ResearchEvent } from '@/types';

const connections: RadarDatabase[] = [];
afterEach(() => { for (const db of connections.splice(0)) if (db.connection.open) db.close(); vi.unstubAllEnvs(); });
function database() {
  const directory = path.resolve('.cache/sqlite-tests'); fs.mkdirSync(directory, {recursive: true});
  const dir = fs.mkdtempSync(path.join(directory, 'archive-'));
  const db = new RadarDatabase(path.join(dir, 'tracker.sqlite'), true); connections.push(db); return db;
}
function record(overrides: Partial<ResearchEvent> = {}): ResearchEvent {
  return {...events[0], id: 'record-one', slug: 'one', sourceUrl: 'https://arxiv.org/abs/2612.00001', provenance: 'automated',
    tracking: {eventId: 'line-one', kind: 'initial', relation: 'independent', matchedBy: 'seed'}, ...overrides};
}
it('skips unchanged records, updates changed content with history, and preserves original identity', () => {
  const db = database();
  expect(db.putRecords([record()])).toMatchObject({added: 1, updated: 0});
  const revision = db.revision();
  expect(db.putRecords([record({updatedAt: '2026-12-09'})])).toMatchObject({skipped: 1, updated: 0});
  expect(db.revision()).toBe(revision);
  expect(db.putRecords([record({slug: 'renamed-title', id: 'new-id', sourceUrl: 'https://arxiv.org/pdf/2612.00001v1.pdf', title: 'Revised title'})])).toMatchObject({added: 0, updated: 1});
  expect(db.records('ingested')).toMatchObject([{slug: 'one', id: 'record-one', title: 'Revised title'}]);
  expect(db.connection.prepare('SELECT COUNT(*) AS n FROM record_history').get()).toEqual({n: 1});
  expect(db.putRecords([record({id: 'version-two', slug: 'version-two', sourceUrl: 'https://arxiv.org/abs/2612.00001v2',
    tracking: {eventId: 'line-one', kind: 'followup', relation: 'same-event', matchedBy: 'heuristic'}})])).toMatchObject({added: 1});
});
it('rolls back events, fingerprints and retry completion as one transaction', () => {
  const db = database();
  db.writeState('materials/source-fixture.json', [{key: 'snapshot', item: {id: 'raw'}, handled: false}]);
  expect(() => db.transaction(() => {
    db.putRecords([record()]);
    db.connection.prepare('INSERT INTO fingerprints VALUES (?,?)').run('one', 'fingerprint');
    db.writeState('materials/source-fixture.json', [{key: 'snapshot', item: {id: 'raw'}, handled: true}]);
    throw new Error('simulated interruption');
  })).toThrow('simulated interruption');
  expect(db.records('ingested')).toEqual([]);
  expect(db.connection.prepare('SELECT * FROM fingerprints').all()).toEqual([]);
  expect(db.readState('materials/source-fixture.json')).toMatchObject([{handled: false}]);
  db.check();
});
it('protects curated content while attaching new evidence', () => {
  const db = database(); db.putRecords([record({provenance: 'curated', title: 'Reviewed title'})]);
  db.putRecords([record({title: 'Automatic replacement', sources: [{url: 'https://example.org/evidence', tier: 'S1', title: 'Evidence'}]})]);
  expect(db.records('ingested')[0]).toMatchObject({title: 'Reviewed title', provenance: 'curated', sources: [{url: 'https://example.org/evidence'}]});
});

it('preserves excluded automatic records and reasons while removing only their active copy', () => {
  const db = database(); const wrong = record();
  db.putRecords([wrong, record({slug:'reviewed',id:'reviewed',sourceUrl:'https://example.org/reviewed',provenance:'curated'})]);
  expect(() => db.excludeIngestedRecord('reviewed', 'incorrect scope')).toThrow('curated');
  expect(() => db.transaction(() => {db.excludeIngestedRecord(wrong.slug, 'not mathematical proof research'); throw new Error('interrupted');})).toThrow('interrupted');
  expect(db.records('ingested')).toHaveLength(2);
  expect(db.readState('excluded-records/one.json')).toBeUndefined();
  expect(db.excludeIngestedRecord(wrong.slug, 'not mathematical proof research')).toBe(true);
  expect(db.excludeIngestedRecord(wrong.slug, 'not mathematical proof research')).toBe(false);
  expect(db.records('ingested').map(e => e.slug)).toEqual(['reviewed']);
  expect(db.readState('excluded-records/one.json')).toMatchObject({record:wrong,reason:'not mathematical proof research'});
  expect(db.connection.prepare('SELECT payload FROM record_history').get()).toEqual({payload:JSON.stringify(wrong)});
  db.check();
});
it('stores retry jobs separately, clears queues, and restores a durable checkpoint', async () => {
  const db = database();
  db.writeState('pending-zh.json', [{event: {slug: 'pending'}, attempts: 2}]);
  db.writeState('documents/body.json', {text: 'Original body', reading: {sections: ['Evidence']}});
  expect(db.connection.prepare("SELECT item_key,attempts FROM collection_items WHERE kind='translation'").get()).toEqual({item_key: 'pending', attempts: 2});
  db.removeState('pending-zh.json'); expect(db.readState('pending-zh.json')).toEqual([]);
  db.connection.prepare('INSERT INTO metadata VALUES (?,?)').run('migration_complete', 'test');
  const snapshot = `${db.file}.snapshot`; await db.connection.backup(snapshot);
  const restored = new RadarDatabase(snapshot); connections.push(restored); restored.check();
  expect(restored.readState('documents/body.json')).toEqual({text: 'Original body', reading: {sections: ['Evidence']}});
});
it('keeps meaningful URL parameters and watched revisions distinct', () => {
  expect(recordIdentity(record({sourceUrl: 'https://www.example.org/article/?p=1&utm_source=test'})))
    .toBe(recordIdentity(record({sourceUrl: 'https://example.org/article?p=1'})));
  expect(recordIdentity(record({sourceUrl: 'https://example.org/?p=1'})))
    .not.toBe(recordIdentity(record({sourceUrl: 'https://example.org/?p=2'})));
  expect(recordIdentity(record({id: 'evt_watch_a', slug: 'revision-a'})))
    .not.toBe(recordIdentity(record({id: 'evt_watch_b', slug: 'revision-b'})));
});
it('preserves legacy ordering and refuses a missing operational archive', () => {
  const db = database();
  db.putRecords([record({slug: 'z-first'}), record({slug: 'a-second', id: 'second'})], 'seed', true);
  expect(db.records('seed').map(r => r.slug)).toEqual(['z-first','a-second']);
  vi.stubEnv('RADAR_STORAGE', 'sqlite'); vi.stubEnv('RADAR_DB_PATH', `${db.file}.missing`);
  expect(() => getRadarDatabase()).toThrow('SQLite archive missing');
});
