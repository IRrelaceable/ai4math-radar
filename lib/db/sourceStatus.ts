import fs from "node:fs";
import path from "node:path";
import type { EventType, SourceTier } from "@/types";
import { EVENT_TYPES } from "@/types";
import { getLiveResearchSources } from "@/lib/sources";
import { OFFICIAL_SOURCE_DEFINITIONS } from "@/lib/sources/catalog";
import { readCustomSources } from "@/lib/sources/custom";
import { writeIngestJson } from './ingested';
import { readState } from './state';
import { getRadarDatabase } from './sqlite';

export const SOURCE_STATUS_DIR = path.join(process.cwd(), "data", "ingested");
export const SOURCE_STATUS_FILE = path.join(SOURCE_STATUS_DIR, "source-status.json");

export type SourceSyncState = "idle" | "success" | "error";

export interface SourceSyncStatus {
  id: string;
  label: string;
  status: SourceSyncState;
  lastAttemptAt?: string;
  lastSuccessAt?: string;
  lastError?: string;
  /** Remote retrieval and downstream completion are independent. */
  fetchStatus?: 'success' | 'error' | 'cooldown';
  processingStatus?: 'complete' | 'pending' | 'error';
  lastFetchAttemptAt?: string;
  lastFetchSuccessAt?: string;
  lastFetchError?: string;
  pendingMaterials?: number;
  pendingTranslations?: number;
  pendingRelations?: number;
  /** Runs in a row that ended in an error; drives the retry backoff. */
  consecutiveFailures?: number;
  cursor?: string;
  accepted?: number;
  added?: number;
  updated?: number;
  rejected?: number;
  total?: number;
}

/** Sync cadence of the scheduled job; one failure costs at least one full interval. */
export const BACKOFF_BASE_MS = 6 * 60 * 60 * 1000;
export const BACKOFF_MAX_MS = 48 * 60 * 60 * 1000;

/**
 * Exponential cooldown for a source that keeps failing (6h → 12h → 24h → 48h).
 * A 429 / 403 / timeout is usually not fixed by hammering the endpoint every
 * scheduled run, so repeated failures progressively space out the retries.
 */
export function backoffMs(failures: number): number {
  if (failures <= 0) return 0;
  return Math.min(BACKOFF_BASE_MS * 2 ** Math.min(failures - 1, 3), BACKOFF_MAX_MS);
}

/** Pure bookkeeping helper, kept separate so the retry policy is testable. */
export function nextFailureCount(
  status: SourceSyncState,
  previous: number | undefined
): number {
  if (status === "success") return 0;
  if (status === "error") return (previous ?? 0) + 1;
  return previous ?? 0;
}

export function readSourceStatuses(): Record<string, SourceSyncStatus> {
  try {
    const parsed: unknown = readState(SOURCE_STATUS_FILE, {});
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, SourceSyncStatus>;
  } catch (error) {
    if (getRadarDatabase()) throw error;
    return {};
  }
}

/**
 * Persist one sync attempt. The file is committed with the ingested events so
 * a GitHub Actions run resumes cursors where the previous one stopped, and so
 * a local sync shows the same history as the deployed build.
 */
export function updateSourceStatus(
  id: string,
  patch: Partial<Omit<SourceSyncStatus, "id">> & { label?: string }
): SourceSyncStatus {
  const existing = readSourceStatuses()[id];
  const status = patch.status ?? existing?.status ?? "idle";
  const next = {
    ...existing,
    ...patch,
    id,
    label: patch.label ?? existing?.label ?? id,
    status,
  } as SourceSyncStatus;
  // Only an explicit success/error result changes the streak; a cursor-only
  // update must not inflate it.
  if (patch.fetchStatus && patch.fetchStatus !== 'cooldown' && patch.lastFetchAttemptAt &&
    patch.lastFetchAttemptAt !== existing?.lastFetchAttemptAt) {
    next.consecutiveFailures = nextFailureCount(patch.fetchStatus, existing?.consecutiveFailures);
  } else if (patch.status && !patch.fetchStatus && patch.processingStatus === undefined) {
    next.consecutiveFailures = nextFailureCount(patch.status, existing?.consecutiveFailures);
  }
  if (patch.fetchStatus === 'cooldown') next.fetchStatus = existing?.fetchStatus ??
    (existing?.status === 'error' ? 'error' : 'cooldown');
  if (patch.fetchStatus === 'success') delete next.lastFetchError;
  // A successful run supersedes the previous failure; a stale message on the
  // sources page made a recovered feed look broken.
  if (next.status === "success" && patch.lastError === undefined) {
    delete next.lastError;
  }

  const current = readSourceStatuses();
  current[id] = next;
  writeIngestJson(SOURCE_STATUS_FILE, current);
  return next;
}

/** Registry entry merged with this machine's persisted sync history. */
export interface SourceView {
  id: string;
  label: string;
  /**
   * Every event class this channel can produce: its fallback default plus the
   * classes matched by its keyword rules. A mixed institute feed can feed the
   * Funding board and the Research board at once, so one source occupies
   * several boards here.
   */
  categories: EventType[];
  /** Editorial evidence tier; shown as the per-source S0–S4 label. */
  sourceTier: SourceTier;
  status: SourceSyncState;
  lastAttemptAt?: string;
  lastSuccessAt?: string;
  lastError?: string;
  cursor?: string;
  accepted?: number;
  added?: number;
  updated?: number;
  rejected?: number;
  total?: number;
}

/**
 * One sync board: all sources sharing an event class. Grouped by event class
 * rather than by editorial tier so a reader can tell "which sources feed the
 * Funding feed" without understanding S0–S4; the tier survives as a per-source
 * label.
 */
export interface CategoryBoard {
  category: EventType;
  sources: SourceView[];
}

/**
 * Source registry + persisted sync statuses.
 *
 * Single source of truth for the public source registry on `/about` and for
 * the sync script, so the two can never drift.
 *
 * `boards` always contains all five event classes in EVENT_TYPES order, even
 * when a class has no sources, so the sync UI renders a stable five-board
 * layout.
 *
 * Grouping uses the same classification the ingest pipeline actually applies:
 * `defaultEventType` is only the fallback, while `eventTypeRules` decides the
 * class of mixed-feed items. Keywords live on the catalog definition, not on
 * the runtime source, so we join by source id here.
 */
export function loadSourceOverview(): { boards: CategoryBoard[] } {
  const statuses = readSourceStatuses();
  const definitions = new Map<string, { eventTypeRules?: { eventType: EventType }[] }>();
  for (const definition of [...OFFICIAL_SOURCE_DEFINITIONS, ...readCustomSources()]) {
    definitions.set(definition.id, definition);
  }

  const sources: SourceView[] = Object.entries(getLiveResearchSources()).map(([id, source]) => {
    const stored = statuses[id];
    const categories = new Set<EventType>();
    if (source.defaultEventType) categories.add(source.defaultEventType);
    for (const rule of definitions.get(id)?.eventTypeRules ?? []) categories.add(rule.eventType);
    if (categories.size === 0) categories.add("Research");
    return {
      id,
      label: source.label,
      categories: [...categories],
      // Every registry source declares a tier; default to official (S1) if a
      // hand-added source forgets one so it still lands on a board.
      sourceTier: source.sourceTier ?? "S1",
      status: stored?.status ?? "idle",
      lastAttemptAt: stored?.lastAttemptAt,
      lastSuccessAt: stored?.lastSuccessAt,
      lastError: stored?.lastError,
      cursor: stored?.cursor,
      accepted: stored?.accepted,
      added: stored?.added,
      updated: stored?.updated,
      rejected: stored?.rejected,
      total: stored?.total,
    };
  });

  const boards: CategoryBoard[] = EVENT_TYPES.map((category) => ({
    category,
    sources: sources.filter((source) => source.categories.includes(category)),
  }));

  return { boards };
}

