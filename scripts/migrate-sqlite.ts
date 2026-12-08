import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { events as seeds } from '@/data/seed/events';
import { SeedStore, mergeEvents } from '@/lib/db/seedStore';
import { normalizeEcosystemEvent } from '@/lib/ecosystem';
import { applyTrustModel } from '@/lib/verification';
import { RadarDatabase, databasePath } from '@/lib/db/sqlite';
import type { ResearchEvent } from '@/types';
import { loadEnv } from './env';

const digest = (rows: ResearchEvent[]) => createHash('sha256').update(JSON.stringify([...rows].sort((a,b) => a.slug.localeCompare(b.slug)))).digest('hex');
async function main() {
  loadEnv();
  const destination = databasePath();
  if (fs.existsSync(destination)) {
    const db = new RadarDatabase(destination); db.upgradeCollections();
    const curatedProtection = db.repairCuratedOverlays(); db.check();
    console.log(JSON.stringify({database: destination, status: 'already-migrated', ingested: db.records('ingested').length, curatedProtection}));
    db.close(); return;
  }
  process.env.RADAR_STORAGE = 'json';
  const before = await new SeedStore().listEvents();
  const root = path.resolve('data/ingested');
  if (!fs.existsSync(path.join(root, 'events.json'))) throw new Error('Migration input missing; restore a SQLite checkpoint instead of creating a blank archive');
  const files: string[] = [];
  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      if (entry.isSymbolicLink()) throw new Error('Migration input cannot contain symlinks');
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file); else if (entry.name.endsWith('.json')) files.push(file);
    }
  }
  walk(root);
  const temporary = `${destination}.migrating-${randomUUID()}`;
  const db = new RadarDatabase(temporary, true);
  try {
    let snapshots = 0, ingested = 0;
    db.transaction(() => {
      db.putRecords(seeds, 'seed', true);
      for (const file of files) {
        const key = path.relative(root, file).replace(/\\/g, '/');
        const value = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (key === 'events.json') {
          if (!Array.isArray(value)) throw new Error('Invalid event migration input');
          ingested = value.length; db.putRecords(value, 'ingested', true);
        } else if (key === 'fingerprints.json') {
          for (const [slug, fingerprint] of Object.entries(value)) {
            if (typeof fingerprint !== 'string') throw new Error('Invalid fingerprint');
            db.connection.prepare('INSERT INTO fingerprints VALUES (?,?)').run(slug, fingerprint);
          }
        } else if (key !== 'custom-sources.json') { db.writeState(key, value); snapshots++; }
      }
      db.connection.prepare('INSERT INTO metadata VALUES (?,?)').run('migration_baseline_digest', digest(before));
      db.connection.prepare('INSERT INTO metadata VALUES (?,?)').run('migration_complete', new Date().toISOString());
    });
    const after = mergeEvents(db.records('seed'), db.records('ingested')).map(normalizeEcosystemEvent).map(applyTrustModel);
    if (digest(before) !== digest(after)) throw new Error('Migrated archive differs from the source baseline; refusing to promote it');
    const curatedProtection = db.repairCuratedOverlays();
    db.check(); db.close();
    fs.renameSync(temporary, destination);
    process.env.RADAR_STORAGE = 'sqlite';
    console.log(JSON.stringify({database: destination, baselineRecords: before.length, ingested,
      stateSnapshots: snapshots, bytes: fs.statSync(destination).size, comparison: 'identical', legacyInputs: 'preserved', curatedProtection}));
  } catch (error) {
    if (db.connection.open) db.close();
    // Leave an incomplete temporary database for diagnosis, never promote it.
    throw error;
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
