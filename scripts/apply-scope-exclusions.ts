import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { scopeExclusion } from '@/lib/curation/exclusions';
import { events as seeds } from '@/data/seed/events';
import { SeedStore } from '@/lib/db/seedStore';
import { eventIdOf } from '@/lib/tracking';
import { readIngestArray, writeIngestJson } from '@/lib/db/ingested';
import { withStorageTransaction } from '@/lib/db/sqlite';
import { writeIngestHealth } from '@/lib/db/ingestHealth';
import { readSourceStatuses } from '@/lib/db/sourceStatus';
import type { ResearchEvent } from '@/types';
import type { Material } from '@/lib/db/materials';

/** Apply only individually reviewed decisions; default is a read-only preview. */
async function main() {
  assert(process.env.RADAR_STORAGE !== 'sqlite', 'This cleanup applies to the operational JSON archive only');
  const write = process.argv.includes('--write');
  const file = 'data/ingested/events.json';
  const records = readIngestArray<ResearchEvent>(file);
  const all = [...seeds, ...records];
  const removed = all.filter(event => scopeExclusion(event));
  const removedBySlug = new Map(removed.map(event => [event.slug, event]));
  const kept = all.filter(event => !scopeExclusion(event));
  const keptEventIds = new Set(kept.map(eventIdOf));
  const removedEventIds = new Set(removed.map(eventIdOf).filter(id => !keptEventIds.has(id)));
  const mutations: { file: string; value: unknown }[] = [];
  let externalized = 0;
  const next = records.filter(event => !scopeExclusion(event)).map(event => {
    // Removing an event may not silently reparent a retained progress node.
    assert(!removedEventIds.has(eventIdOf(event)), `Retained progress requires review: ${event.slug}`);
    assert(!event.tracking?.relatedTo || !removedEventIds.has(event.tracking.relatedTo.eventId), `Retained event edge requires review: ${event.slug}`);
    assert(!event.tracking?.matchedToSlug || !removedBySlug.has(event.tracking.matchedToSlug), `Retained target requires review: ${event.slug}`);
    return { ...event, relatedWorks: event.relatedWorks.map(work => {
      const slug = /^\/(?:en\/|zh\/)?research\/([^/?#]+)/.exec(work.url ?? '')?.[1];
      const target = slug && removedBySlug.get(slug);
      if (!target) return work;
      externalized++;
      return { ...work, url: target.paperUrl ?? target.sourceUrl };
    }) };
  });
  if (JSON.stringify(records) !== JSON.stringify(next)) mutations.push({ file, value: next });
  const fingerprintFile = 'data/ingested/fingerprints.json';
  const fingerprints = JSON.parse(fs.readFileSync(fingerprintFile, 'utf8'));
  for (const slug of removedBySlug.keys()) delete fingerprints[slug];
  mutations.push({ file: fingerprintFile, value: fingerprints });
  let excludedMaterials = 0;
  const checkedAt = new Date().toISOString();
  const materialsDirectory = 'data/ingested/materials';
  const hash = (items: Material[]) => createHash('sha256').update(JSON.stringify(items.map(({ key, item }) => ({ key, item })))).digest('hex');
  for (const name of fs.existsSync(materialsDirectory) ? fs.readdirSync(materialsDirectory).filter(name => /^source-.*\.json$/.test(name)) : []) {
    const materialFile = path.join(materialsDirectory, name);
    const items = readIngestArray<Material>(materialFile);
    const before = hash(items); let changed = false;
    for (const entry of items) {
      const exclusion = scopeExclusion(entry.item);
      if (!exclusion) continue;
      if (entry.decision?.reason === `Reviewed scope exclusion: ${exclusion.reason}` && entry.handled) continue;
      entry.handled = true;
      entry.decision = { status: 'excluded', checkedAt, reason: `Reviewed scope exclusion: ${exclusion.reason}` };
      delete entry.lastError; delete entry.nextAttemptAt;
      excludedMaterials++; changed = true;
    }
    assert.equal(hash(items), before, 'Raw source snapshots must remain unchanged');
    if (changed) mutations.push({ file: materialFile, value: items });
  }
  for (const name of ['pending-zh.json', 'pending-relations.json']) {
    const queueFile = `data/ingested/${name}`;
    const queue = readIngestArray<{ event: ResearchEvent }>(queueFile);
    const remaining = queue.filter(entry => !scopeExclusion(entry.event));
    if (remaining.length !== queue.length) mutations.push({ file: queueFile, value: remaining });
  }
  // Narrow the completed round to retained identities. Its original report
  // is backed up, and no successful check or timestamp is fabricated.
  const roundFile = 'data/ingested/discovery/full-sweep.json';
  if (fs.existsSync(roundFile)) {
    const round = JSON.parse(fs.readFileSync(roundFile, 'utf8'));
    const removedTargets: string[] = round.eventIds.filter((id: string) => removedEventIds.has(id));
    if (removedTargets.length) {
      const adjustment = { checkedAt, reason: 'Individually reviewed application-only exclusions', removedTargets };
      round.eventIds = round.eventIds.filter((id: string) => !removedEventIds.has(id));
      round.totalTargets = round.eventIds.length;
      round.currentArchiveRecords = (await new SeedStore().listEvents()).length;
      round.scopeAdjustments = [...(round.scopeAdjustments ?? []), adjustment];
      round.arxiv.targets = round.arxiv.targets.filter((target: {eventId: string}) => !removedEventIds.has(target.eventId));
      for (const [key, status] of Object.entries({successful:'success', failed:'error', pagination:'pagination', unattempted:'unattempted', missing:'missing'})) {
        round.arxiv[key] = round.arxiv.targets.filter((target: {status: string}) => target.status === status).length;
      }
      const newsFile = 'data/ingested/discovery/news-scan.json';
      const news = JSON.parse(fs.readFileSync(newsFile, 'utf8'));
      if (news.identitiesMatched === round.eventIds.length + removedTargets.length) {
        news.identitiesMatched = round.eventIds.length;
        news.scopeAdjustments = [...(news.scopeAdjustments ?? []), adjustment];
        mutations.push({file: newsFile, value: news});
        round.news = {...round.news, ...news};
      }
      round.complete = round.arxiv.successful === round.totalTargets && Boolean(round.news.complete);
      mutations.push({file: roundFile, value: round});
    }
  }
  const report = { checkedAt, write, removedPublishedRecords: removedBySlug.size,
    removedIngestedRecords: records.length - next.length, excludedMaterials, externalized,
    retainedRecords: (await new SeedStore().listEvents()).length,
    removed: [...removedBySlug.values()].map(event => ({ slug: event.slug, title: event.title, sourceUrl: event.sourceUrl,
      category: scopeExclusion(event)!.category, reason: scopeExclusion(event)!.reason })) };
  let backup: string | undefined;
  if (write) {
    backup = path.resolve('.cache', `application-scope-backup-${Date.now()}`);
    fs.mkdirSync(backup, { recursive: true });
    for (const mutation of mutations) if (fs.existsSync(mutation.file)) {
      const target = path.join(backup, mutation.file); fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(mutation.file, target);
    }
    fs.writeFileSync(path.join(backup, 'removed-records.json'), JSON.stringify(removed, null, 2));
    withStorageTransaction(() => {
      for (const mutation of mutations) writeIngestJson(mutation.file, mutation.value);
      const archive = 'data/ingested/excluded-records/application-scope-20261209.json';
      const prior = readIngestArray<ResearchEvent>(archive);
      writeIngestJson(archive, [...new Map([...prior, ...removed].map(event => [event.slug, event])).values()]);
    });
    writeIngestHealth(readSourceStatuses());
  }
  fs.mkdirSync('.cache/tracking-check', { recursive: true });
  fs.writeFileSync('.cache/tracking-check/application-scope-cleanup.json', JSON.stringify({ ...report, backup }, null, 2));
  console.log(JSON.stringify({ ...report, removed: undefined, backup }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
