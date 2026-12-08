import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { RadarDatabase, databasePath } from '@/lib/db/sqlite';
import { SeedStore } from '@/lib/db/seedStore';

async function main() {
  const root = path.resolve('data/ingested');
  const marker = path.join(root, '.json-migration.json');
  const write = process.argv.includes('--write');
  if (write && fs.existsSync(marker)) throw new Error('JSON was already restored; refusing to overwrite it from an older database');
  const db = new RadarDatabase(databasePath()); db.check();
  process.env.RADAR_STORAGE = 'sqlite';
  const before = await new SeedStore().listEvents();
  const values = new Map<string, unknown>(db.stateKeys().map(key => [key, db.readState(key)]));
  values.set('events.json', db.records('ingested'));
  values.set('fingerprints.json', Object.fromEntries((db.connection.prepare('SELECT slug,fingerprint FROM fingerprints').all() as {slug:string;fingerprint:string}[]).map(r => [r.slug,r.fingerprint])));
  values.set('history/sqlite-history.json', db.connection.prepare('SELECT layer,slug,changed_at,payload FROM record_history ORDER BY sequence').all());
  const backup = path.resolve('.cache/json-return/legacy-inputs');
  if (write) for (const [key, value] of values) {
    const target = path.resolve(root, key);
    if (!target.startsWith(root + path.sep) || !key.endsWith('.json') || key === 'custom-sources.json') throw new Error(`Invalid export key: ${key}`);
    if (fs.existsSync(target)) {
      const original = path.join(backup, key); fs.mkdirSync(path.dirname(original), {recursive:true});
      if (!fs.existsSync(original)) fs.copyFileSync(target, original);
    }
    fs.mkdirSync(path.dirname(target), {recursive:true});
    const temporary = `${target}.restoring`;
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), 'utf8'); fs.renameSync(temporary, target);
    assert.deepEqual(JSON.parse(fs.readFileSync(target,'utf8')), value);
  }
  let identical: boolean | undefined;
  if (write) {
    process.env.RADAR_STORAGE = 'json';
    const after = await new SeedStore().listEvents();
    assert.deepEqual(after, before, 'Restoring JSON changed the effective archive');
    identical = true;
    fs.writeFileSync(marker, JSON.stringify({restoredAt:new Date().toISOString(),source:databasePath(),records:after.length}));
  }
  const report = {mode:write?'restored':'preview',ingested:db.records('ingested').length,merged:before.length,stateFiles:values.size,
    archiveIdentical:identical,sqlitePreserved:true,rawState:'local only; not part of the public website'};
  db.close(); fs.mkdirSync('.cache/json-return',{recursive:true});
  fs.writeFileSync('.cache/json-return/export-report.json', JSON.stringify(report,null,2)); console.log(JSON.stringify(report));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
