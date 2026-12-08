import type { ResearchEvent } from '@/types';
import { canonicalRecordUrl } from './recordIdentity';

export function isCuratedRecord(record: ResearchEvent): boolean {
  return (record.provenance ?? 'curated') === 'curated';
}

/** Keep the preferred record intact. Only evidence from the same owned source
 * may supplement it; a slug collision alone is not event-identity evidence. */
export function supplementRecord(preferred: ResearchEvent, other: ResearchEvent): ResearchEvent {
  if (!preferred.sourceUrl || canonicalRecordUrl(preferred.sourceUrl) !== canonicalRecordUrl(other.sourceUrl)) return preferred;
  // A read of this exact record may refresh capture metadata without replacing
  // editorial prose or inheriting a different article's reading/translation.
  const reading = other.reading?.status === 'read' && preferred.id === other.id && preferred.slug === other.slug &&
    preferred.title === other.title && preferred.date === other.date ? other.reading : preferred.reading;
  if (!other.sources?.length) return reading === preferred.reading ? preferred : {...preferred, reading};
  const sources = new Map((preferred.sources ?? []).map(source => [canonicalRecordUrl(source.url), source]));
  for (const source of other.sources) {
    const key = canonicalRecordUrl(source.url);
    const reviewed = sources.get(key);
    sources.set(key, reviewed ? {...source, ...reviewed} : source);
  }
  // Never inherit translations/reading/relatedWorks from a different snapshot
  // of curated prose: those fields can change both presentation and matching.
  return {...preferred, ...(reading && {reading}), sources: [...sources.values()]};
}
