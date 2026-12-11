import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { RawResearchItem, ResearchEvent } from "@/types";
import { assertValidTracking } from "@/lib/tracking";
import { getRadarDatabase, recordIdentity, withStorageTransaction } from './sqlite';
import { readState, writeState, removeState } from './state';
import { events as seeds } from '@/data/seed/events';
import { isCuratedRecord, supplementRecord } from '@/lib/curatedRecord';
import { scopeExclusion } from '@/lib/curation/exclusions';

/** JSON is the operational store. SQLite is available only when explicitly
 * selected for migration inspection and rollback validation. */
export const INGESTED_DIR = path.join(process.cwd(), "data", "ingested");
export const INGESTED_FILE = path.join(INGESTED_DIR, "events.json");
const FINGERPRINT_FILE = path.join(INGESTED_DIR, "fingerprints.json");
const PENDING_ZH_FILE = path.join(INGESTED_DIR, "pending-zh.json");

export function readIngestArray<T>(file: string): T[] {
  try {
    const data: unknown = readState(file, []);
    if (!Array.isArray(data)) throw new Error("expected a JSON array");
    return data as T[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error(`Cannot read ${file}`, { cause: error });
  }
}

export function writeIngestJson(file: string, data: unknown): void {
  writeState(file, data);
}

/** Modification time of the ingested cache, used to invalidate the seed store. */
export function ingestedFileMtimeMs(): number {
  const db = getRadarDatabase();
  if (db) return db.revision();
  try {
    return fs.statSync(INGESTED_FILE).mtimeMs;
  } catch {
    return 0;
  }
}

export function readIngestedEvents(): ResearchEvent[] {
  const db = getRadarDatabase();
  if (db) return db.records('ingested');
  return readIngestArray<ResearchEvent>(INGESTED_FILE);
}

/**
 * Content fingerprint of the *source* item, not of the event.
 *
 * Summarization is the expensive step (an LLM call per accepted item), so it
 * must be skipped when a slug is already stored and its source text has not
 * changed. The event's own summary is LLM-rewritten, so it cannot be used to
 * tell whether the source moved on — hash the raw title + abstract instead.
 */
export function fingerprintItem(item: RawResearchItem): string {
  const canonical = `${item.title.trim()}\n\n${item.abstract?.trim() ?? ""}` +
    (item.referenceUrls?.length ? `\n\n${[...new Set(item.referenceUrls)].sort().join("\n")}` : "") +
    (item.originalSource ? `\n\n${item.originalSource.url}` : "") +
    (item.sourceId === "event-response-search" && item.githubUrl ? `\n\n${item.githubUrl}` : "") +
    (item.responseEvidence ? `\n\n${JSON.stringify(item.responseEvidence)}` : "") +
    (item.publicationUpdate ? `\n\n${JSON.stringify(item.publicationUpdate)}` : "");
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/**
 * slug -> source fingerprint for every event persisted so far. Used by the
 * pipeline to decide whether an already-stored slug needs re-summarizing.
 */
export function readIngestedFingerprints(): Map<string, string> {
  const db = getRadarDatabase();
  if (db) return new Map((db.connection.prepare('SELECT slug,fingerprint FROM fingerprints').all() as {slug: string; fingerprint: string}[]).map(r => [r.slug, r.fingerprint]));
  try {
    const parsed: unknown = readState(FINGERPRINT_FILE, {});
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return new Map(
        Object.entries(parsed as Record<string, string>).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string"
        )
      );
    }
    return new Map();
  } catch {
    return new Map();
  }
}

/** Record fingerprints for the items that were actually persisted. */
export function writeIngestedFingerprints(entries: Iterable<[string, string]>): void {
  const db = getRadarDatabase();
  if (db) { db.transaction(() => { for (const [slug, fp] of entries) db.connection.prepare('INSERT INTO fingerprints VALUES (?,?) ON CONFLICT(slug) DO UPDATE SET fingerprint=excluded.fingerprint').run(slug, fp); }); return; }
  const merged = readIngestedFingerprints();
  for (const [slug, fp] of entries) merged.set(slug, fp);
  writeIngestJson(FINGERPRINT_FILE, Object.fromEntries(merged));
}

/** Merge by slug: newer content wins, the original createdAt is preserved. */
export function appendIngestedEvents(events: ResearchEvent[]): {
  added: number;
  updated: number;
  total: number;
  skipped?: number;
} {
  const excludedCount = events.filter(event => scopeExclusion(event)).length;
  events = events.filter(event => !scopeExclusion(event));
  const db = getRadarDatabase();
  if (db) {
    events.forEach(assertValidTracking);
    const result = db.putRecords(events);
    return { ...result, skipped: (result.skipped ?? 0) + excludedCount };
  }
  return withStorageTransaction(() => {
    const existing = readIngestArray<ResearchEvent>(INGESTED_FILE);
    const bySlug = new Map(existing.map(e => [e.slug, e]));
    const historyFile = path.join(INGESTED_DIR, 'history', 'record-history.json');
    const history = readIngestArray<{record:ResearchEvent;changedAt:string}>(historyFile);
    let added=0, updated=0, skipped=excludedCount;
    for (const event of events) {
      assertValidTracking(event);
      let previous = bySlug.get(event.slug);
      if (!previous) {
        const same = [...bySlug.values()].filter(e => recordIdentity(e) === recordIdentity(event) &&
          !(isCuratedRecord(e) && isCuratedRecord(event) && e.id !== event.id));
        if (same.length > 1) throw new Error(`Ambiguous source identity: ${event.sourceUrl}`);
        previous = same[0];
      }
      const curated = seeds.find(e => e.slug === (previous?.slug ?? event.slug) && isCuratedRecord(e));
      let next: ResearchEvent;
      if (curated && event.provenance !== 'curated') {
        if (recordIdentity(curated) !== recordIdentity(event)) throw new Error(`Automated source conflicts with curated slug: ${event.slug}`);
        next = supplementRecord(previous ? supplementRecord(curated, previous) : curated, event);
      } else if (previous && isCuratedRecord(previous) && event.provenance !== 'curated') next = supplementRecord(previous,event);
      else next = {...event,...(previous ? {id:previous.id,slug:previous.slug,createdAt:previous.createdAt} : {})};
      if (previous && recordContent(previous) === recordContent(next)) {skipped++;continue;}
      if (previous) {updated++;history.push({record:previous,changedAt:new Date().toISOString()});} else added++;
      bySlug.set(next.slug,next);
    }
    if (added || updated) {
      writeIngestJson(INGESTED_FILE,[...bySlug.values()]);
      if (updated) writeIngestJson(historyFile,history);
    }
    return {added,updated,skipped,total:bySlug.size};
  });
}

function recordContent(event: ResearchEvent): string {
  const {updatedAt:_updated,lastSyncedAt:_synced,...content}=event;
  const stable=(value:unknown):string => Array.isArray(value)?`[${value.map(stable).join(',')}]`
    : value && typeof value==='object'?`{${Object.entries(value).filter(([,v])=>v!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${JSON.stringify(k)}:${stable(v)}`).join(',')}}`
    : JSON.stringify(value) ?? 'null';
  return stable(content);
}

/**
 * One event held out of the archive because its Chinese card fields were
 * incomplete after the enrichment call.
 *
 * The event itself is fully enriched (summary, entities, direction, tracking
 * link) — only the zh text is missing. Holding it here instead of failing the
 * whole source keeps the cursor moving and lets the next run retry JUST the
 * translation instead of paying for enrichment all over again.
 */
export interface PendingZhEntry {
  event: ResearchEvent;
  /** Original source item, present for new entries. */
  material?: RawResearchItem;
  /** Card fields missing when the event was last tried. */
  missing: string[];
  /** Consecutive runs that failed to complete the translation. */
  attempts: number;
  firstHeldAt: string;
  lastTriedAt: string;
}

/**
 * Read durable translation state. Missing means no queue. Corruption is an
 * error because the source cursor may have moved beyond these records.
 */
export function readPendingZh(): PendingZhEntry[] {
  const entries = readIngestArray<PendingZhEntry>(PENDING_ZH_FILE);
  if (entries.some((entry) => typeof entry?.event?.slug !== "string" ||
    typeof entry.event.updatedAt !== "string" || !Array.isArray(entry.missing) || !Number.isInteger(entry.attempts))) {
    throw new Error(`Invalid queue entry in ${PENDING_ZH_FILE}`);
  }
  return entries;
}

/** Replace the queue. An empty queue removes the file so state stays honest. */
export function writePendingZh(entries: PendingZhEntry[]): void {
  if (entries.length === 0) {
    removeState(PENDING_ZH_FILE);
    return;
  }
  writeIngestJson(PENDING_ZH_FILE, entries);
}
