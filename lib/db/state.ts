import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getRadarDatabase } from './sqlite';

/** Legacy path names are keys, never files once the SQLite archive is active. */
function managedKey(file: string): string | undefined {
  const relative = path.relative(path.resolve('data/ingested'), path.resolve(file));
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || relative === 'custom-sources.json') return undefined;
  return relative.replace(/\\/g, '/');
}
export function readState<T>(file: string, fallback: T): T {
  const key = managedKey(file), db = key ? getRadarDatabase() : undefined;
  if (db) {
    if (key === 'events.json') return db.records('ingested') as T;
    return db.readState<T>(key!) ?? fallback;
  }
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback; throw error; }
}
export function writeState(file: string, value: unknown): void {
  const key = managedKey(file), db = key ? getRadarDatabase() : undefined;
  if (db) {
    if (key === 'events.json') { if (!Array.isArray(value)) throw new Error('Events must be an array'); db.putRecords(value); }
    else db.writeState(key!, value);
    return;
  }
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${randomUUID()}.tmp`;
  try { fs.writeFileSync(temporary, JSON.stringify(value, null, 2), 'utf8'); fs.renameSync(temporary, file); }
  finally { fs.rmSync(temporary, {force: true}); }
}
export function removeState(file: string): void {
  const key = managedKey(file), db = key ? getRadarDatabase() : undefined;
  if (db) db.removeState(key!); else fs.rmSync(file, {force: true});
}
export function listStateFiles(directory: string): string[] {
  const key = managedKey(path.join(directory, '_'))?.slice(0, -1);
  const db = key ? getRadarDatabase() : undefined;
  if (db) return db.stateKeys(key!).map(k => k.slice(key!.length)).filter(k => !k.includes('/'));
  return fs.existsSync(directory) ? fs.readdirSync(directory) : [];
}
