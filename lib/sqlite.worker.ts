import type { SqlJsStatic, Database } from 'sql.js';
import { runPublicQuery, type DatabaseQuery } from './publicDatabase';

const scope = self as unknown as {
  importScripts: (...urls: string[]) => void;
  initSqlJs: (options: {locateFile: (file: string) => string}) => Promise<SqlJsStatic>;
  postMessage: (message: unknown) => void;
  onmessage: ((event: MessageEvent) => void) | null;
};
let opened: Promise<Database> | undefined;
async function open(base: string): Promise<Database> {
  scope.importScripts(`${base}/sqlite/sql-wasm.js`);
  const engine = scope.initSqlJs({locateFile: file => `${base}/sqlite/${file}`});
  const pointer = await fetch(`${base}/data/current.txt`, {cache: 'no-store'});
  if (!pointer.ok) throw new Error(`Database version HTTP ${pointer.status}`);
  const filename = (await pointer.text()).trim();
  if (!/^site-[a-f0-9]{20}\.sqlite$/.test(filename)) throw new Error('Invalid public database version');
  const compressed = typeof DecompressionStream !== 'undefined';
  const response = await fetch(`${base}/data/${filename}${compressed ? '.gz' : ''}`);
  if (!response.ok) throw new Error(`Database HTTP ${response.status}`);
  let bytes = await response.arrayBuffer();
  const header = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (compressed && header[0] === 0x1f && header[1] === 0x8b) {
    bytes = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  const SQL = await engine;
  const db = new SQL.Database(new Uint8Array(bytes));
  if (db.exec('PRAGMA user_version')[0]?.values[0]?.[0] !== 1) { db.close(); throw new Error('Unsupported public database schema'); }
  db.run('PRAGMA query_only=ON');
  return db;
}
scope.onmessage = async ({data}: MessageEvent<{id: number; base: string; query: DatabaseQuery}>) => {
  try {
    opened ??= open(data.base).catch(error => { opened = undefined; throw error; });
    const database = await opened;
    scope.postMessage({id: data.id, result: runPublicQuery(database, data.query)});
  } catch (error) { scope.postMessage({id: data.id, error: String(error)}); }
};
