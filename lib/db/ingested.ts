import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { RawResearchItem, ResearchEvent } from "@/types";
import { assertValidTracking } from "@/lib/tracking";
import { getRadarDatabase } from './sqlite';
import { readState, writeState, removeState } from './state';

/** SQLite-backed ingest API. Historical file names are logical keys retained
 * for compatible migration and offline fixtures; production never rewrites them. */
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
  try {
    const raw = fs.readFileSync(INGESTED_FILE, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ResearchEvent[]) : [];
  } catch {
    return [];
  }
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
    const raw = fs.readFileSync(FINGERPRINT_FILE, "utf8");
    const parsed = JSON.parse(raw) as unknown;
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
  const db = getRadarDatabase();
  if (db) { events.forEach(assertValidTracking); return db.putRecords(events); }
  fs.mkdirSync(INGESTED_DIR, { recursive: true });
  const existing = readIngestArray<ResearchEvent>(INGESTED_FILE);
  const bySlug = new Map(existing.map((e) => [e.slug, e]));

  let added = 0;
  let updated = 0;
  for (const event of events) {
    // Last line of defence: nothing without a valid Event link may be written.
    assertValidTracking(event);
    const previous = bySlug.get(event.slug);
    if (previous) updated += 1;
    else added += 1;
    bySlug.set(event.slug, {
      ...event,
      createdAt: previous?.createdAt ?? event.createdAt,
      updatedAt: event.updatedAt,
    });
  }

  const next = [...bySlug.values()].sort((a, b) => b.date.localeCompare(a.date));
  writeIngestJson(INGESTED_FILE, next);
  return { added, updated, total: next.length };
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
