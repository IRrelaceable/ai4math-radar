import { events } from "@/data/seed/events";
import type { ResearchEvent, SearchResult, TopicStat } from "@/types";
import { matchesQuery, sortEvents, eventSearchText } from "@/lib/utils";
import { normalizeEcosystemEvent } from "@/lib/ecosystem";
import { applyTrustModel } from "@/lib/verification";
import type { ListEventsOptions, ResearchStore, TopicDetail } from "./store";
import { buildTopicStats, searchEvents } from "./shared";
import { readIngestedEvents } from "./ingested";
import { getRadarDatabase } from './sqlite';
import { dedupePersonStories } from "./storyDedupe";
import { isEventRecord,eventIdOf,eventLinkOf } from "@/lib/event-id";
import { isCuratedRecord, supplementRecord } from '@/lib/curatedRecord';
import { scopeExclusion } from '@/lib/curation/exclusions';

/** Path-level URL identity; homepages are ignored so distinct events are not merged. */
function sourceKey(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.replace(/\/+$/, "");
    if (!pathname) return undefined;
    const host = parsed.hostname.replace(/^www\./, "");
    const section = parsed.hash.startsWith("#:~:text=") ? parsed.hash : "";
    return `${host}${pathname}${parsed.search}${section}`.toLowerCase();
  } catch {
    return undefined;
  }
}

function preferEvent(a: ResearchEvent, b: ResearchEvent): ResearchEvent {
  // Seed records omit `provenance`; they are curated by construction, so an
  // absent value must not lose to a newer automated copy of the same URL.
  const aCurated = (a.provenance ?? "curated") === "curated";
  const bCurated = (b.provenance ?? "curated") === "curated";
  if (aCurated !== bCurated) return aCurated ? a : b;
  return (b.updatedAt ?? "") > (a.updatedAt ?? "") ? b : a;
}

/**
 * Merge curated and ingested data. Slugs dedupe the same story, and the same
 * article arriving through two sources (e.g. a page source and that site's RSS
 * feed) is reduced to one card; curated prose wins over automated prose.
 */
export function mergeEvents(
  seed: ResearchEvent[],
  ingested: ResearchEvent[]
): ResearchEvent[] {
  const bySlug = new Map<string, ResearchEvent>();
  for (const event of seed) if (!scopeExclusion(event)) bySlug.set(event.slug, event);
  for (const event of ingested) {
    if (scopeExclusion(event)) continue;
    const previous = bySlug.get(event.slug);
    if (!previous) { bySlug.set(event.slug, event); continue; }
    const preferred = isCuratedRecord(previous) && event.provenance !== 'curated'
      ? previous : preferEvent(previous, event);
    bySlug.set(event.slug, supplementRecord(preferred, preferred === previous ? event : previous));
  }

  const byUrl = new Map<string, ResearchEvent>();
  const byCurated = new Map<string, ResearchEvent>();
  const seedSlugs = new Set(seed.map(event=>event.slug));
  const byRecord: ResearchEvent[] = [];
  // Curated milestones may cite different passages of one history page.
  // Their record identities survive even when the owned source URL is shared.
  const curatedUrls = new Set([...bySlug.values()].filter(isCuratedRecord).map(event => sourceKey(event.sourceUrl)));
  for (const event of bySlug.values()) {
    // A watched revision has its own identity even when several revisions
    // cite the same changelog. Its stable slug was deduplicated above.
    if (event.id.startsWith("evt_watch_")) {
      byRecord.push(event);
      continue;
    }
    const key = sourceKey(event.sourceUrl);
    if(isCuratedRecord(event)){
      // Retain separate milestones, but collapse aliases of the same source
      // at the same point of one reviewed event line. Seed URLs stay stable.
      const identity=`${key??event.id}\n${eventIdOf(event)}\n${eventLinkOf(event)?.kind??'initial'}\n${event.date}`;
      const previous=byCurated.get(identity);
      byCurated.set(identity,!previous?event:seedSlugs.has(previous.slug)?previous:seedSlugs.has(event.slug)?event:preferEvent(previous,event));
      continue;
    }
    if (!key) {
      byRecord.push(event);
      continue;
    }
    // An automated copy adds no new curated milestone merely by changing its slug.
    if (curatedUrls.has(key)) continue;
    const existing = byUrl.get(key);
    byUrl.set(key, existing ? preferEvent(existing, event) : event);
  }
  return dedupePersonStories([...byCurated.values(), ...byUrl.values(), ...byRecord]);
}

/**
 * SeedStore - the default data source.
 *
 * Merges curated seeds with accepted JSON records. PostgreSQL and SQLite are
 * explicit local alternatives; ordinary builds and collection use JSON.
 */
export class SeedStore implements ResearchStore {
  private readonly all: ResearchEvent[];

  constructor(seed?: ResearchEvent[]) {
    // Curated seed data + whatever the ingest pipeline has accepted so far.
    // Trust-model fields are derived once per event when not set explicitly.
    this.all = mergeEvents(seed ?? getRadarDatabase()?.records('seed') ?? events, readIngestedEvents())
      .map(normalizeEcosystemEvent)
      .map(applyTrustModel);
  }

  async listEvents(options: ListEventsOptions = {}): Promise<ResearchEvent[]> {
    const { eventType, area, q, evidence, tier, model, benchmark, dataset, since, year, limit } = options;
    let list = this.all;
    if (eventType) list = list.filter((e) => e.eventType === eventType);
    if (area && area.toLowerCase() !== "all") {
      list = list.filter((e) => e.researchArea === area);
    }
    if (q && q.trim()) {
      list = list.filter((e) => matchesQuery(eventSearchText(e), q));
    }
    // Evidence/source filters (AND-combined).
    if (evidence) list = list.filter((e) => e.evidenceLevel === evidence);
    if (tier) list = list.filter((e) => e.sourceTier === tier);
    // Facet filters: exact membership in the event's arrays.
    if (model) list = list.filter((e) => (e.model ?? []).includes(model));
    if (benchmark) list = list.filter((e) => (e.benchmark ?? []).includes(benchmark));
    if (dataset) list = list.filter((e) => (e.dataset ?? []).includes(dataset));
    /* Time filter (ISO dates compare lexicographically). */
    if (since) list = list.filter((e) => e.date >= since);
    if (year) list = list.filter((e) => e.date.startsWith(year));
    const sorted = sortEvents(list);
    return limit && limit > 0 ? sorted.slice(0, limit) : sorted;
  }

  async getEventBySlug(slug: string): Promise<ResearchEvent | null> {
    return this.all.find((e) => e.slug === slug) ?? null;
  }

  async listTopics(): Promise<TopicStat[]> {
    return buildTopicStats(this.all.filter(isEventRecord));
  }

  async getTopic(slug: string): Promise<TopicDetail | null> {
    const stat = (await this.listTopics()).find((t) => t.slug === slug);
    if (!stat) return null;
    const list = sortEvents(
      this.all.filter((e) => isEventRecord(e) && e.researchArea === stat.topic)
    );
    return { stat, events: list };
  }

  async search(query: string): Promise<SearchResult> {
    return searchEvents(this.all.filter(isEventRecord), query);
  }
}
