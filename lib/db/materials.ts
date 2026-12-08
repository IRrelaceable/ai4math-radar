import path from "node:path";
import { createHash } from "node:crypto";
import type { RawResearchItem, ResearchEvent } from "@/types";
import type { TrackingReview } from "@/lib/tracking";
import { INGESTED_DIR, readIngestArray, writeIngestJson } from "./ingested";
import { readState } from './state';
import { withStorageTransaction } from './sqlite';
import { canonicalRecordUrl } from '@/lib/recordIdentity';

export interface Material {
  key: string;
  item: RawResearchItem;
  collectedAt: string;
  handled?: true;
  attempts?: number;
  nextAttemptAt?: string;
  lastError?: string;
  decision?: { status: "excluded"; reason: string; checkedAt: string };
}

/** Capture sources before enrichment or cursor advancement. Different source
 * revisions are retained and unfinished batches can be replayed from disk. */
export function materialRetryDelay(attempts: number): number {
  // Persistent failures keep retrying, but stop competing with fresh work.
  return attempts < 5 ? Math.min(3_600_000, 30_000 * 2 ** Math.max(0, attempts - 1))
    : Math.min(7 * 86_400_000, 86_400_000 * 2 ** Math.min(3, attempts - 5));
}

export function stageMaterials(sourceId: string, items: RawResearchItem[], force = false,
  options: { directory?: string; now?: () => number; slowRetryLimit?: number; limit?:number } = {}) {
  const now = options.now ?? Date.now;
  const file = path.join(options.directory ?? INGESTED_DIR, "materials", `source-${encodeURIComponent(sourceId)}.json`);
  const stored = readIngestArray<Material>(file);
  if (stored.some((entry) => typeof entry?.key !== "string" || typeof entry.item?.id !== "string")) {
    throw new Error(`Invalid material entry in ${file}`);
  }
  const byKey = new Map(stored.map((entry) => [entry.key, entry]));
  const headsFile = path.join(options.directory ?? INGESTED_DIR, 'materials', `heads-${encodeURIComponent(sourceId)}.json`);
  const savedHeads = readState<Record<string,string>>(headsFile, {});
  if (!savedHeads || typeof savedHeads !== 'object' || Array.isArray(savedHeads) || Object.values(savedHeads).some(value => typeof value !== 'string')) throw new Error('Invalid material head index');
  const heads = new Map(Object.entries(savedHeads));
  const identity = (item: RawResearchItem) => item.url ? canonicalRecordUrl(item.url) : `id:${item.id}`;
  // Bootstrap older archives in observed insertion order, retaining all snapshots.
  if (!heads.size) for (const entry of stored) heads.set(identity(entry.item), entry.key);
  let changed = false;
  for (const item of items) {
    const key = createHash("sha256").update(JSON.stringify(item)).digest("hex");
    if (!byKey.has(key)) { byKey.set(key, { key, item, collectedAt: new Date(now()).toISOString() }); changed = true; }
    const owned = identity(item);
    if (heads.get(owned) !== key) {
      heads.set(owned, key);
      const current = byKey.get(key)!;
      // A source can revert to content seen before. That is a new observation,
      // while receiving an unchanged active snapshot remains a no-op.
      delete current.handled; delete current.decision; delete current.lastError;
      delete current.nextAttemptAt; delete current.attempts;
      changed = true;
    }
  }
  for (const entry of byKey.values()) {
    if (!entry.handled && heads.get(identity(entry.item)) !== entry.key) {
      entry.handled = true;
      entry.decision = {status: 'excluded', reason: 'Superseded by a newer observed snapshot of the same source record', checkedAt: new Date(now()).toISOString()};
      delete entry.nextAttemptAt; changed = true;
    }
  }
  const due = [...byKey.values()].filter((entry) => !entry.handled && (force ||
    !entry.nextAttemptAt || Date.parse(entry.nextAttemptAt) <= now()));
  const pending = (force ? due : [
    ...due.filter((entry) => (entry.attempts ?? 0) < 5),
    ...due.filter((entry) => (entry.attempts ?? 0) >= 5)
      .sort((a, b) => (a.nextAttemptAt ?? '').localeCompare(b.nextAttemptAt ?? ''))
      .slice(0, options.slowRetryLimit ?? 2),
  ]).slice(0,options.limit??Infinity);
  withStorageTransaction(() => {
    if (changed) writeIngestJson(file, [...byKey.values()]);
    if (JSON.stringify(Object.fromEntries(heads)) !== JSON.stringify(savedHeads)) writeIngestJson(headsFile, Object.fromEntries(heads));
  });
  return {
    items: pending.map((entry) => entry.item),
    finish(unfinished: { item: RawResearchItem; error: string }[] = [], excluded: {item:RawResearchItem;reason:string}[] = []) {
      if (!pending.length) return;
      const remaining = new Map(unfinished.map(({ item, error }) =>
        [createHash("sha256").update(JSON.stringify(item)).digest("hex"), error]));
      const exclusions=new Map(excluded.map(({item,reason})=>[createHash('sha256').update(JSON.stringify(item)).digest('hex'),reason]));
      for (const entry of pending) {
        const error = remaining.get(entry.key);
        if (!error) {
          entry.handled = true; delete entry.lastError; delete entry.nextAttemptAt;
          const reason=exclusions.get(entry.key);
          if(reason)entry.decision={status:'excluded',reason,checkedAt:new Date(now()).toISOString()};
          continue;
        }
        entry.attempts = (entry.attempts ?? 0) + 1;
        entry.lastError = error;
        entry.nextAttemptAt = new Date(now() + materialRetryDelay(entry.attempts)).toISOString();
      }
      writeIngestJson(file, [...byKey.values()]);
    },
  };
}

export interface PendingRelation {
  event: ResearchEvent;
  material?: RawResearchItem;
  review: TrackingReview;
  enrichmentPending?: boolean;
  reviewFingerprint?: string;
  evidenceRetry?: { attempts: number; lastAttemptAt: string; nextAttemptAt: string; lastError?: string };
}

/** Keep the original snapshot and its exclusion reason together. */
export function recordMaterialExclusion(item: RawResearchItem, reason: string): void {
  if (!item.sourceId) throw new Error("An excluded material must identify its source");
  const file = path.join(INGESTED_DIR, "materials", `source-${encodeURIComponent(item.sourceId)}.json`);
  const entries = readIngestArray<Material>(file);
  const matches = entries.filter((entry) => entry.item.id === item.id && entry.item.url === item.url &&
    entry.item.title === item.title && entry.item.abstract === item.abstract);
  if (!matches.length) throw new Error("Cannot exclude material without its durable source snapshot");
  for (const entry of matches) entry.decision = { status: "excluded", reason, checkedAt: new Date().toISOString() };
  writeIngestJson(file, entries);
}

const RELATIONS_FILE = path.join(INGESTED_DIR, "pending-relations.json");

export function readPendingRelations(): PendingRelation[] {
  const entries = readIngestArray<PendingRelation>(RELATIONS_FILE);
  if (entries.some((entry) => typeof entry?.event?.slug !== "string" || !Array.isArray(entry.review?.candidates))) {
    throw new Error(`Invalid queue entry in ${RELATIONS_FILE}`);
  }
  return entries;
}

export function writePendingRelations(entries: PendingRelation[]): void {
  writeIngestJson(RELATIONS_FILE, entries);
}
