import type { ResearchEvent } from '@/types';
import { canonicalRecordUrl } from './recordIdentity';

export function isCuratedRecord(record: ResearchEvent): boolean {
  return (record.provenance ?? 'curated') === 'curated';
}

/** Keep the preferred record intact. Only evidence from the same owned source
 * may supplement it; a slug collision alone is not event-identity evidence. */
export function supplementRecord(preferred: ResearchEvent, other: ResearchEvent): ResearchEvent {
  if (!preferred.sourceUrl || canonicalRecordUrl(preferred.sourceUrl) !== canonicalRecordUrl(other.sourceUrl)) return preferred;
  if (!other.sources?.length) return preferred;
  const sources = new Map((preferred.sources ?? []).map(source => [canonicalRecordUrl(source.url), source]));
  for (const source of other.sources) {
    const key = canonicalRecordUrl(source.url);
    const reviewed = sources.get(key);
    sources.set(key, reviewed ? {...source, ...reviewed} : source);
  }
  // Never inherit translations/reading/relatedWorks from a different snapshot
  // of curated prose: those fields can change both presentation and matching.
  return {...preferred, sources: [...sources.values()]};
}
