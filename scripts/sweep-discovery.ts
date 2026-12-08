import { readState } from '@/lib/db/state';
import fs from 'node:fs';
import path from 'node:path';
import { SeedStore } from '@/lib/db/seedStore';
import { writeIngestJson } from '@/lib/db/ingested';
import { stageMaterials } from '@/lib/db/materials';
import { inspectIngestHealth, writeIngestHealth } from '@/lib/db/ingestHealth';
import { readSourceStatuses, updateSourceStatus } from '@/lib/db/sourceStatus';
import { eventIdOf } from '@/lib/event-id';
import { buildTrackingIdentities, type DiscoveryState } from '@/lib/tracking/identities';
import { confirmNewsDelivery, createAllEventDiscovery, createAllEventNewsDiscovery } from '@/lib/sources/eventDiscovery';

/** Complete a frozen target rotation, without LLM calls or publication.
 * A throttled service ends this invocation; the next invocation resumes the
 * same round and its query-specific offsets after the persisted cooldown. */
async function main() {
  const directory = path.resolve('data/ingested/discovery');
  const file = path.join(directory, 'full-sweep.json');
  type Round = { startedAt: string; eventIds: string[]; complete?: boolean; stagedTotal?: number; stagedThisInvocation?: number };
  const read = <T>(name: string, fallback: T): T => {
    try { return readState(path.join(directory, name), fallback); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; return fallback; }
  };
  const archive = await new SeedStore().listEvents();
  const currentIdentities = buildTrackingIdentities(archive);
  const previous = read<Round | undefined>('full-sweep.json', undefined);
  const reportOnly = process.argv.includes('--report-only');
  if (reportOnly && !previous) throw new Error('No discovery round exists; run sync:discovery first');
  const round = previous && (reportOnly || (!previous.complete && !process.argv.includes('--new-round'))) ? previous : {
    startedAt: new Date().toISOString(), eventIds: currentIdentities.map(({ eventId }) => eventId),
  };
  // Explicitly join new identities without discarding the unfinished round's
  // original boundary or its per-query resume checkpoints.
  if (process.argv.includes('--include-new')) {
    round.eventIds = [...new Set([...round.eventIds, ...currentIdentities.map(({eventId}) => eventId)])];
  }
  const ids = new Set(round.eventIds);
  const stagedBefore = round === previous ? previous.stagedTotal ?? previous.stagedThisInvocation ?? 0 : 0;
  const snapshot = archive.filter((event) => ids.has(eventIdOf(event)));
  const identities = buildTrackingIdentities(snapshot);
  const deadlineAt = Date.now() + 15 * 60_000;
  const errors: string[] = [];
  let staged = 0;
  let report: ReturnType<typeof checkpoint>;
  function checkpoint() {
    const state = read<DiscoveryState>('arxiv-state.json', {});
    const news = read<{ checkedAt?: string; complete?: boolean; identitiesMatched?: number }>('news-scan.json', {});
    const targets = round.eventIds.map((eventId) => {
      const check = state[eventId] ?? {};
      const status = !identities.some((identity) => identity.eventId === eventId) ? 'missing'
        : check.lastSuccessAt && check.lastSuccessAt >= round.startedAt && !check.error ? 'success'
        : check.lastAttemptAt && check.lastAttemptAt >= round.startedAt
          ? check.error?.startsWith('More discovery pages') ? 'pagination' : 'error' : 'unattempted';
      return { eventId, status, ...check };
    });
    const successful = targets.filter(({ status }) => status === 'success').length;
    const newsComplete = Boolean(news.complete && news.checkedAt && news.checkedAt >= round.startedAt && news.identitiesMatched === identities.length);
    const value = { startedAt: round.startedAt, eventIds: round.eventIds, updatedAt: new Date().toISOString(),
      complete: successful === round.eventIds.length && newsComplete, currentArchiveRecords: archive.length,
      totalTargets: round.eventIds.length, addedTargetsSinceStart: currentIdentities.filter(({ eventId }) => !ids.has(eventId)).length,
      arxiv: { successful, failed: targets.filter(({ status }) => status === 'error').length,
        pagination: targets.filter(({ status }) => status === 'pagination').length,
        unattempted: targets.filter(({ status }) => status === 'unattempted').length,
        missing: targets.filter(({ status }) => status === 'missing').length,
        service: read('arxiv-service.json', {}), scope: 'arxiv-metadata-api-query-matching', targets },
      news: { ...news, fetchComplete: Boolean(news.complete), complete: newsComplete, scope: 'registered-publisher-feed-pool' },
      stagedThisInvocation: staged, stagedTotal: stagedBefore + staged, errors,
      note: 'Target registration, remote checks, staged materials and published progress are separate counts. No LLM or publication in this command.' };
    writeIngestJson(file, value);
    return value;
  }
  report = checkpoint();
  const news = createAllEventNewsDiscovery(() => snapshot, { directory });
  if (!reportOnly) try {
    const items = await news.fetchRecent({ limit: 600 });
    stageMaterials(news.id, items);
    confirmNewsDelivery(items, directory);
    staged += items.length;
    if (news.lastFetchIssue) errors.push(news.lastFetchIssue);
  } catch (error) { errors.push(`news: ${String(error)}`); }
  report = checkpoint();
  while (!reportOnly && Date.now() < deadlineAt && report.arxiv.successful < round.eventIds.length) {
    const source = createAllEventDiscovery(() => snapshot, { directory, maxBatches: identities.length,
      completedAfter: round.startedAt, deadlineAt, maxConsecutiveFailures: 3, maxQueryCharacters: 700, retryBudgetMs: 60_000 });
    const before = JSON.stringify(report.arxiv.targets);
    try {
      const items = await source.fetchRecent({ limit: 200 });
      stageMaterials(source.id, items);
      source.confirmStaged?.(items);
      staged += items.length;
      if (source.lastFetchIssue && !errors.includes(source.lastFetchIssue)) errors.push(source.lastFetchIssue);
    } catch (error) { errors.push(`arxiv: ${String(error)}`); }
    report = checkpoint();
    const service = read<{ nextAttemptAt?: string }>('arxiv-service.json', {});
    if ((service.nextAttemptAt && Date.parse(service.nextAttemptAt) > Date.now()) ||
      source.lastFetchIssue?.startsWith('Paused after ') ||
      before === JSON.stringify(report.arxiv.targets)) break;
  }
  report = checkpoint();
  const pending = inspectIngestHealth();
  for (const [id, counts] of Object.entries(pending.sources)) {
    if (id === 'unattributed') continue;
    updateSourceStatus(id, { ...counts, status: 'error', processingStatus: 'pending',
      ...(id === news.id && report.news.checkedAt ? {
        // New identities can make the round incomplete without any HTTP failure.
        fetchStatus: report.news.fetchComplete ? 'success' : 'error', lastFetchAttemptAt: report.news.checkedAt,
        ...(report.news.fetchComplete ? { lastFetchSuccessAt: report.news.checkedAt } : {}),
      } : id === 'event-response-search' && report.arxiv.successful + report.arxiv.failed + report.arxiv.pagination > 0 ? {
        fetchStatus: report.arxiv.failed ? 'error' : 'success',
        lastFetchAttemptAt: report.arxiv.targets.map(({ lastAttemptAt }) => lastAttemptAt).filter((value): value is string => Boolean(value)).sort().at(-1),
        ...(report.arxiv.failed ? { lastFetchError: 'Whole-archive arXiv rotation has failed target checks; see discovery/full-sweep.json' } : {}),
      } : {}),
      lastError: 'Discovered material is durably staged; downstream processing is still pending' });
  }
  writeIngestHealth(readSourceStatuses());
  console.log(JSON.stringify({ report: file, complete: report.complete, totalTargets: report.totalTargets,
    arxiv: { successful: report.arxiv.successful, failed: report.arxiv.failed, pagination: report.arxiv.pagination,
      unattempted: report.arxiv.unattempted, missing: report.arxiv.missing }, news: report.news,
    stagedThisInvocation: staged, errors }));
  if (!report.complete) process.exitCode = 2;
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
