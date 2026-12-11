import reviewed from '@/data/curation/excluded-events.json';
import { arxivVersionOf } from '@/lib/utils';

interface OwnedSource {
  slug?: string;
  url?: string;
  sourceUrl?: string;
  paperUrl?: string;
}

function sourceIdentity(url: string): string {
  const paper = arxivVersionOf(url);
  if (paper) return `arxiv:${paper.id.toLowerCase()}`;
  try {
    const parsed = new URL(url);
    return `${parsed.hostname.replace(/^www\./, '').toLowerCase()}${parsed.pathname.replace(/\/+$/, '')}${parsed.search}`;
  } catch { return url; }
}

const bySlug = new Map(reviewed.map(entry => [entry.slug, entry]));
const bySource = new Map(reviewed.map(entry => [sourceIdentity(entry.sourceUrl), entry]));

/** Match only the record's own identity, never works it merely cites.
 * Paper revisions and abs/html/pdf URL variants share one reviewed decision. */
export function scopeExclusion(record: OwnedSource): (typeof reviewed)[number] | undefined {
  const slug = record.slug && bySlug.get(record.slug);
  if (slug) return slug;
  for (const url of [record.url, record.sourceUrl, record.paperUrl]) {
    const entry = url && bySource.get(sourceIdentity(url));
    if (entry) return entry;
  }
  return undefined;
}
