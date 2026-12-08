import type { ResearchEvent } from '@/types';
import { eventIdOf, eventLinkOf, primaryArtifactUrls } from '@/lib/event-id';
import { arxivVersionOf } from '@/lib/utils';
import { doiOf } from '@/lib/doi';

export interface TrackingIdentity {
  eventId: string; title: string; firstDate: string; sourceSlugs: string[];
  artifacts: string[]; arxivIds: string[]; dois: string[]; repositories: string[];
  names: string[]; arxivQuery: string; newsQuery: string;
}
const quoted = (value: string) => `"${value.replace(/["\\\r\n]/g, ' ').replace(/\s+/g, ' ').trim()}"`;

/** Every event has a subject identity, including papers without code and ecosystem events. */
export function buildTrackingIdentities(events: Iterable<ResearchEvent>): TrackingIdentity[] {
  const groups = new Map<string, ResearchEvent[]>();
  for (const event of events) { const id = eventIdOf(event); groups.set(id, [...(groups.get(id) ?? []), event]); }
  return [...groups].map(([eventId, records]) => {
    const initials = records.filter((record) => (eventLinkOf(record)?.kind ?? 'initial') === 'initial');
    const primary = (initials.length ? initials : records).sort((a, b) => a.date.localeCompare(b.date))[0];
    const artifacts = [...new Set(primaryArtifactUrls(primary))];
    const arxivIds = [...new Set(artifacts.flatMap((url) => arxivVersionOf(url)?.id ?? []))];
    const dois = [...new Set(artifacts.flatMap((url) => doiOf(url) ?? []))];
    const repositories = [...new Set(artifacts.flatMap((url) => /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)/i.exec(url)?.[1].toLowerCase() ?? []))];
    const name = primary.title.replace(/[“”"‘’]/g, '').replace(/\s+/g, ' ').trim();
    const namedPrefix = /^([A-Za-z][A-Za-z0-9_.-]{3,50})(?:\s*:\s*|\s+[—–]\s*)/.exec(name)?.[1];
    const names = [...new Set([name, ...(namedPrefix ? [namedPrefix] : [])])].filter(Boolean);
    const clauses = [...arxivIds, ...dois].map((id) => `all:${quoted(id)}`);
    clauses.push(...repositories.map((repo) => `abs:${quoted(repo)}`));
    for (const title of names.slice(0, 2)) clauses.push(`all:${quoted(title.slice(0, 180))}`);
    return { eventId, title: primary.title, firstDate: primary.date, sourceSlugs: records.map(({ slug }) => slug),
      artifacts, arxivIds, dois, repositories, names, arxivQuery: clauses.join(' OR '),
      newsQuery: names.slice(0, 2).map(quoted).join(' OR ') };
  }).sort((a, b) => a.eventId.localeCompare(b.eventId));
}

export interface DiscoveryCheck { lastAttemptAt?: string; lastSuccessAt?: string; error?: string; nextAttemptAt?: string; offset?: number;
  queryKey?: string; searchSince?: string; completedThrough?: string }
export type DiscoveryState = Record<string, DiscoveryCheck>;

/** Oldest unchecked identities rotate first. Errors never count as successful coverage. */
export function planDiscoveryBatches(identities: TrackingIdentity[], state: DiscoveryState, now = new Date(), maxCharacters = 1700) {
  const eligible = [...identities].sort((a, b) => a.eventId.localeCompare(b.eventId));
  const batches: { identities: TrackingIdentity[]; query: string }[] = [];
  for (const identity of eligible) {
    const part = `(${identity.arxivQuery})`;
    let current = batches.at(-1);
    if (!current || current.query.length + part.length + 4 > maxCharacters) { current = { identities: [], query: '' }; batches.push(current); }
    current.query += `${current.query ? ' OR ' : ''}${part}`; current.identities.push(identity);
  }
  return batches.filter((batch) => batch.identities.every(({ eventId }) => !state[eventId]?.nextAttemptAt || Date.parse(state[eventId].nextAttemptAt!) <= now.valueOf()))
    .sort((a, b) => {
      const checked = (batch: typeof a) => batch.identities.map(({ eventId }) => state[eventId]?.lastAttemptAt ?? '').sort()[0];
      return checked(a).localeCompare(checked(b));
    });
}
