import fs from 'node:fs';
import path from 'node:path';
import type { RawResearchItem, ResearchEvent } from '@/types';
import { appendIngestedEvents } from '@/lib/db/ingested';
import { eventIdOf, eventLinkOf } from '@/lib/event-id';
import { arxivVersionOf } from '@/lib/utils';
import { compactReading, createDocumentReader, paperDocumentUrl } from './reader';
import { readState, writeState } from '@/lib/db/state';

/** Resume historical reading in bounded batches without model calls or editorial rewrites. */
export async function backfillDocumentReadings(all: ResearchEvent[], { limit = 5, slug,
  read = createDocumentReader(), directory = path.resolve('data/ingested/discovery') }:
  { limit?: number; slug?: string; read?: (item: RawResearchItem) => Promise<RawResearchItem>; directory?: string } = {}) {
  fs.mkdirSync(directory, { recursive: true }); const queueFile = path.join(directory, 'document-queue.json');
  let attempts: Record<string, { attemptedAt: string; nextAttemptAt?: string; error?: string }> = {};
  attempts = readState(queueFile, attempts);
  const material = (record: ResearchEvent): RawResearchItem => ({ id: record.id, title: record.title, abstract: record.summary,
    source: record.sourceType, sourceType: record.sourceType,
    url: arxivVersionOf(record.sourceUrl) ? record.sourceUrl : record.paperUrl ?? record.sourceUrl });
  const eligible = all.filter((record) => paperDocumentUrl(material(record)));
  const pending = eligible.filter((record) => record.reading?.status !== 'read' && (!slug || record.slug.includes(slug)) &&
    (!attempts[record.slug]?.nextAttemptAt || Date.parse(attempts[record.slug].nextAttemptAt!) <= Date.now()))
    .sort((a, b) => (attempts[a.slug]?.attemptedAt ?? '').localeCompare(attempts[b.slug]?.attemptedAt ?? '') || b.date.localeCompare(a.date)).slice(0, limit);
  const results: { slug: string; status: string; format?: string; failure?: string }[] = [];
  let cursor = 0; const completed = new Map<number, RawResearchItem>();
  await Promise.all(Array.from({ length: Math.min(2, pending.length) }, async () => {
    while (cursor < pending.length) { const index = cursor++; completed.set(index, await read(material(pending[index]))); }
  }));
  // File persistence stays sequential even though downloads overlap.
  for (const [index, record] of pending.entries()) {
    const item = completed.get(index)!; attempts[record.slug] = { attemptedAt: new Date().toISOString() };
    if (item.reading?.status !== 'read') {
      attempts[record.slug].error = item.reading?.failure ?? 'No readable paper body';
      attempts[record.slug].nextAttemptAt = new Date(Date.now() + 3_600_000).toISOString();
    } else {
      appendIngestedEvents([{ ...record, reading: compactReading(item.reading),
        tracking: eventLinkOf(record) ?? { eventId: eventIdOf(record), kind: 'initial', relation: 'independent', matchedBy: 'seed' } }]);
    }
    writeState(queueFile, attempts);
    results.push({ slug: record.slug, status: item.reading?.status ?? 'unavailable', format: item.reading?.format, failure: item.reading?.failure });
  }
  return { eligiblePapers: eligible.length, previouslyRead: eligible.filter(({ reading }) => reading?.status === 'read').length,
    completed: results.filter(({ status }) => status === 'read').length,
    remaining: eligible.filter(({ reading }) => reading?.status !== 'read').length - results.filter(({ status }) => status === 'read').length, results };
}
