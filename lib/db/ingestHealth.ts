import fs from 'node:fs';
import path from 'node:path';
import { INGESTED_DIR, readIngestArray, writeIngestJson, type PendingZhEntry } from './ingested';
import type { Material, PendingRelation } from './materials';
import type { SourceSyncStatus } from './sourceStatus';
import { listStateFiles } from './state';

export function inspectIngestHealth(directory = INGESTED_DIR, now = new Date()) {
  const materialsDir = path.join(directory, 'materials');
  const files = listStateFiles(materialsDir).filter((name) => /^source-.*\.json$/.test(name));
  const materials = files.flatMap((name) => readIngestArray<Material>(path.join(materialsDir, name))
    .filter((entry) => !entry.handled).map((entry) => ({ sourceId: decodeURIComponent(name.slice(7, -5)),
      id: entry.item.id, url: entry.item.url, attempts: entry.attempts ?? 0, error: entry.lastError,
      nextAttemptAt: entry.nextAttemptAt, slowRetry: (entry.attempts ?? 0) >= 5,
      due: !entry.nextAttemptAt || Date.parse(entry.nextAttemptAt) <= now.valueOf() })));
  const translations = readIngestArray<PendingZhEntry>(path.join(directory, 'pending-zh.json')).map((entry) => ({
    sourceId: entry.material?.sourceId ?? 'unattributed', slug: entry.event.slug,
    attempts: entry.attempts, missing: entry.missing,
  }));
  const relations = readIngestArray<PendingRelation>(path.join(directory, 'pending-relations.json')).map((entry) => ({
    sourceId: entry.material?.sourceId ?? 'unattributed', slug: entry.event.slug,
    reason: entry.review.reason, candidates: entry.review.candidates.length,
    nextAttemptAt: entry.evidenceRetry?.nextAttemptAt,
  }));
  const sources: Record<string, { pendingMaterials: number; pendingTranslations: number; pendingRelations: number }> = {};
  for (const [kind, entries] of [['pendingMaterials', materials], ['pendingTranslations', translations], ['pendingRelations', relations]] as const) {
    for (const { sourceId } of entries) {
      sources[sourceId] ??= { pendingMaterials: 0, pendingTranslations: 0, pendingRelations: 0 };
      sources[sourceId][kind] += 1;
    }
  }
  return { checkedAt: now.toISOString(), totals: { materials: materials.length, translations: translations.length,
    relations: relations.length, slowRetries: materials.filter((entry) => entry.slowRetry).length }, sources,
    materials, translations, relations };
}

export function writeIngestHealth(statuses: Record<string, SourceSyncStatus>, directory = INGESTED_DIR) {
  const queues = inspectIngestHealth(directory);
  const fetchFailures = Object.values(statuses).filter((entry) => entry.fetchStatus === 'error' ||
    (!entry.fetchStatus && !entry.processingStatus && entry.status === 'error')).map(({ id, lastFetchError, lastError, lastFetchAttemptAt, lastAttemptAt }) => ({
    sourceId: id, error: lastFetchError ?? lastError, attemptedAt: lastFetchAttemptAt ?? lastAttemptAt,
  }));
  const processingFailures = Object.values(statuses).filter((entry) => entry.processingStatus === 'error')
    .map(({ id, lastError }) => ({ sourceId: id, error: lastError }));
  const healthy = !Object.values(queues.totals).some(Boolean) && !fetchFailures.length &&
    !Object.values(statuses).some((entry) => entry.processingStatus === 'error');
  const report = { ...queues, healthy, fetchFailures, processingFailures };
  writeIngestJson(path.join(directory, 'ingest-health.json'), report);
  const message = `Ingest health: ${queues.totals.materials} unfinished materials (${queues.totals.slowRetries} slow retries), ` +
    `${queues.totals.translations} translations, ${queues.totals.relations} relations, ${fetchFailures.length} fetch failures`;
  if (healthy) console.log(`[health] ${message}`);
  else {
    console.warn(`[health] ${message}; details: data/ingested/ingest-health.json`);
    if (process.env.GITHUB_ACTIONS === 'true') console.warn(`::warning title=Ingest incomplete::${message}`);
  }
  return report;
}
