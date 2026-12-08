import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';

const mode = process.argv[2];
const file = path.resolve(process.env.RADAR_DB_PATH ?? 'data/runtime/tracker.sqlite');
const directory = path.resolve('.cache/sqlite-checkpoint');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
fs.mkdirSync(directory, {recursive: true});

function validate(address) {
  const db = new Database(address, {readonly: true, fileMustExist: true});
  try {
    if (db.pragma('integrity_check', {simple: true}) !== 'ok') throw new Error('Checkpoint integrity check failed');
    if (db.prepare("SELECT value FROM metadata WHERE key='schema_version'").get()?.value !== '1') throw new Error('Unsupported checkpoint schema');
    if (!db.prepare("SELECT value FROM metadata WHERE key='migration_complete'").get()) throw new Error('Checkpoint migration incomplete');
    if (!db.prepare('SELECT COUNT(*) AS n FROM records').get().n) throw new Error('Refusing an empty archive checkpoint');
  } finally { db.close(); }
}
async function snapshot() {
  validate(file);
  const target = path.join(directory, 'tracker.sqlite');
  const temporary = `${target}.${randomUUID()}.tmp`;
  const db = new Database(file, {readonly: true, fileMustExist: true});
  try { await db.backup(temporary); } finally { db.close(); }
  validate(temporary);
  fs.renameSync(temporary, target);
  const checksum = sha(fs.readFileSync(target));
  fs.writeFileSync(`${target}.sha256`, `${checksum}  tracker.sqlite\n`);
  return {target, checksum};
}
async function api(endpoint, options = {}) {
  const token = process.env.GITHUB_TOKEN;
  if (!token || !process.env.GITHUB_REPOSITORY) throw new Error('GitHub checkpoint operation requires GITHUB_TOKEN and GITHUB_REPOSITORY');
  const url = endpoint.startsWith('https://') ? endpoint : `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${endpoint}`;
  const host = new URL(url).hostname;
  if (host !== 'api.github.com' && host !== 'uploads.github.com') throw new Error('Unexpected checkpoint API host');
  const response = await fetch(url, {...options, headers: {
    authorization: `Bearer ${token}`, accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28', ...(options.headers ?? {}),
  }, signal: AbortSignal.timeout(120_000)});
  if (!response.ok) throw new Error(`GitHub checkpoint request failed: HTTP ${response.status}`);
  return response;
}
async function restore() {
  if (fs.existsSync(file)) { validate(file); console.log('SQLite checkpoint already present; preserved'); return; }
  const releases = await (await api('/releases?per_page=100')).json();
  const latest = releases.filter(r => !r.draft && r.tag_name.startsWith('radar-state-'))
    .sort((a,b) => b.published_at.localeCompare(a.published_at))[0];
  if (!latest) { console.log('No SQLite checkpoint yet; explicit JSON migration will bootstrap the archive'); return; }
  const asset = name => {
    const found = latest.assets.find(a => a.name === name);
    if (!found) throw new Error(`Checkpoint asset missing: ${name}`);
    return found.url;
  };
  const checksum = (await (await api(asset('tracker.sqlite.sha256'), {headers: {accept: 'application/octet-stream'}})).text()).trim().split(/\s+/)[0];
  if (!/^[a-f0-9]{64}$/.test(checksum)) throw new Error('Invalid checkpoint checksum');
  const bytes = Buffer.from(await (await api(asset('tracker.sqlite'), {headers: {accept: 'application/octet-stream'}})).arrayBuffer());
  if (sha(bytes) !== checksum) throw new Error('Checkpoint checksum mismatch; refusing to restore');
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.restore-${randomUUID()}`;
  fs.writeFileSync(temporary, bytes); validate(temporary); fs.renameSync(temporary, file);
  fs.writeFileSync(path.join(directory, 'restored.sha256'), checksum);
  console.log(`Restored ${latest.tag_name}: ${bytes.length} bytes`);
}
async function save() {
  const {target, checksum} = await snapshot();
  const previous = path.join(directory, 'restored.sha256');
  if (fs.existsSync(previous) && fs.readFileSync(previous, 'utf8').trim() === checksum) { console.log('SQLite checkpoint unchanged'); return; }
  if (!process.env.GITHUB_RUN_ID || !process.env.GITHUB_SHA) throw new Error('Checkpoint release requires a GitHub Actions run identity');
  const release = await (await api('/releases', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({
    tag_name: `radar-state-${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT ?? '1'}`,
    target_commitish: process.env.GITHUB_SHA, name: `Radar data ${new Date().toISOString()}`,
    draft: true, prerelease: true, body: `SQLite data checkpoint. SHA-256: ${checksum}. Code: ${process.env.GITHUB_SHA}.`,
  })})).json();
  for (const name of ['tracker.sqlite','tracker.sqlite.sha256']) {
    await api(`${release.upload_url.replace(/\{.*$/, '')}?name=${encodeURIComponent(name)}`, {
      method: 'POST', headers: {'content-type': 'application/octet-stream'}, body: fs.readFileSync(path.join(directory, name)),
    });
  }
  // Drafts are never restored. Publish only after both assets have been uploaded.
  await api(`/releases/${release.id}`, {method: 'PATCH', headers: {'content-type': 'application/json'}, body: JSON.stringify({draft: false, prerelease: true})});
  console.log(`Saved SQLite checkpoint ${release.tag_name}`);
}
try {
  if (mode === 'restore') await restore();
  else if (mode === 'save') await save();
  else if (mode === 'backup') console.log(JSON.stringify(await snapshot()));
  else throw new Error('Usage: node scripts/sqlite-checkpoint.mjs restore|save|backup');
} catch (error) { console.error(error.message); process.exitCode = 1; }
