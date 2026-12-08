import type {
  EventEntities,
  EventLink,
  EventRelationEdge,
  EventUpdateKind,
  RawResearchItem,
  RelatedKind,
  ResearchEvent,
  TrackedEvent,
} from "@/types";
import { EVENT_RELATIONS, EVENT_UPDATE_KINDS } from "@/types";
import { classifyRelation, decisionToLink } from "@/lib/relation-classifier";
import { mentionedProject } from "@/data/seed/projects";
import {
  EVENT_MATCH_LOOKBACK_DAYS,
  defaultEventId,
  eventIdOf,
  eventLinkOf,
  isExternalResponse,
  primaryArtifactUrls,
  type EventCandidate,
} from "@/lib/event-id";
import { findIdentityCandidates } from "@/lib/event-identity";
import { sourceLinkKey } from "@/lib/sourceLink";
import { arxivVersionOf } from "@/lib/utils";
import { paperDois } from "@/lib/doi";
import { needsOriginalSource } from '@/lib/sourceProvenance';

// Re-exported so existing callers keep a single import surface.
export { EVENT_MATCH_LOOKBACK_DAYS, defaultEventId, eventIdOf, eventLinkOf } from "@/lib/event-id";

function mergeEntities(target: EventEntities, source: EventEntities | undefined): EventEntities {
  if (!source) return target;
  const out = { ...target };
  for (const key of ["people", "institutions", "projects", "systems"] as const) {
    const values = [...(out[key] ?? []), ...(source[key] ?? [])];
    if (values.length) out[key] = [...new Map(values.map((value) => [value.toLowerCase(), value])).values()];
  }
  return out;
}

/**
 * Materialize public Events from immutable source records. Existing events
 * without an explicit link each retain a deterministic singleton Event, so
 * the migration never loses history or breaks an old detail URL.
 */
export function buildTrackedEvents(events: ResearchEvent[]): TrackedEvent[] {
  const tracked = new Map<string, TrackedEvent>();
  for (const event of events) {
    const id = eventIdOf(event);
    const link = eventLinkOf(event);
    const step = {
      id: `${id}:${event.id}`,
      eventId: id,
      eventSlug: event.slug,
      date: event.date,
      kind: link?.kind ?? "initial",
      title: event.title,
      summary: event.summary,
      sourceUrl: event.sourceUrl,
      sources: event.sources,
      evidenceLevel: event.evidenceLevel,
      publicationStatus: event.publicationStatus,
      ...(link?.note && !link.relatedTo && { note: link.note }),
      ...(link?.evidence && !link.relatedTo && { evidence: link.evidence }),
    } as const;
    const existing = tracked.get(id);
    const relation =
      link?.relatedTo &&
      ({
        fromEventId: id,
        toEventId: link.relatedTo.eventId,
        kind: link.relatedTo.kind,
        reason: link.relatedTo.reason,
        ...(link.note && { note: link.note }),
        ...(link.evidence && { evidence: link.evidence }),
      } satisfies EventRelationEdge);
    if (!existing) {
      tracked.set(id, {
        id,
        title: event.title,
        summary: event.summary,
        startedAt: event.date,
        latestAt: event.date,
        researchArea: event.researchArea,
        eventType: event.eventType,
        entities: mergeEntities({}, event.entities),
        progress: [step],
        projectId: link?.projectId,
        relations: relation ? [relation] : [],
      });
      continue;
    }
    existing.progress.push(step);
    existing.entities = mergeEntities(existing.entities, event.entities);
    existing.projectId ??= link?.projectId;
    if (relation) {
      const current = existing.relations.find((edge) => edge.toEventId === relation.toEventId && edge.kind === relation.kind);
      if (!current) existing.relations.push(relation);
      else {
        current.note ??= relation.note;
        current.evidence ??= relation.evidence;
      }
    }
    // A re-report adds a Source but never moves dates. Audits/corrections are
    // real progress points, so they advance the dates, but they never compete
    // for the headline. Which initial/followup owns the headline is decided
    // after all records are seen (below), so ingest order cannot change it.
    if (step.kind !== "report") {
      if (event.date < existing.startedAt) existing.startedAt = event.date;
      if (event.date >= existing.latestAt) existing.latestAt = event.date;
    }
  }
  const materialized = [...tracked.values()].map((event) => {
    const progress = event.progress.sort(
      (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)
    );
    // An Event's headline is its identity: the initial record that established
    // it. Follow-ups, audits, corrections and re-reports are timeline steps,
    // not a new headline — a release Event stays the release even after new
    // results are added to it. Decided after grouping so record order cannot
    // change the result.
    const headline = progress.find((step) => step.kind === "initial");
    return {
      ...event,
      ...(headline
        ? { title: headline.title, summary: headline.summary }
        : {}),
      progress,
    };
  });

  // Relation edges are stored once, on the Event that points outward. Mirror
  // each edge onto its target so both pages show the connection; the curated
  // data stays unidirectional. `fromEventId` still names the source Event,
  // which is how the renderer tells an outgoing edge from an incoming one.
  const byId = new Map(materialized.map((event) => [event.id, event]));
  for (const source of materialized) {
    for (const edge of [...source.relations]) {
      if (edge.fromEventId !== source.id) continue;
      const target = byId.get(edge.toEventId);
      if (!target || target.id === source.id) continue;
      if (
        target.relations.some(
          (existing) =>
            existing.fromEventId === edge.fromEventId &&
            existing.toEventId === edge.toEventId &&
            existing.kind === edge.kind
        )
      )
        continue;
      target.relations.push({ ...edge });
    }
  }

  return materialized.sort(
    (a, b) => b.latestAt.localeCompare(a.latestAt) || a.id.localeCompare(b.id)
  );
}

/** Timeline steps; a "report" step is source-only and stays out of the timeline. */
export function updatesOf(event: TrackedEvent): TrackedEvent["progress"] {
  return event.progress.filter((step) => step.kind !== "report");
}

/**
 * Reader-facing tracked Events. A singleton Event still exists (its detail
 * page), but only Events with confirmed Updates, a Project or an explicit
 * relation earn a place in the /events index.
 */
export function isTracked(event: TrackedEvent): boolean {
  return updatesOf(event).length >= 2 || Boolean(event.projectId) || event.relations.length > 0;
}

export function publishedEvents(events: ResearchEvent[]): TrackedEvent[] {
  return buildTrackedEvents(events).filter(isTracked);
}

/** Source slug -> published Event id, for list surfaces that decide whether to show a link. */
export function publishedEventIdBySlug(events: ResearchEvent[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const event of publishedEvents(events)) {
    for (const step of event.progress) index.set(step.eventSlug, event.id);
  }
  return index;
}

/**
 * Source slug -> current collection state of its Event line, for every card.
 * count = number of source records in the line (progress.length), including
 * media re-reports — NOT the timeline update count. Derived from the same
 * buildTrackedEvents() the detail page uses, so the two can never disagree.
 */
export function trackingSummaryBySlug(
  events: ResearchEvent[]
): Map<string, { eventId: string; count: number }> {
  const index = new Map<string, { eventId: string; count: number }>();
  for (const tracked of buildTrackedEvents(events)) {
    const responseCount = tracked.relations.filter((edge) => isExternalResponse(edge, tracked.id)).length;
    const summary = { eventId: tracked.id, count: tracked.progress.length, ...(responseCount && { responseCount }) };
    for (const step of tracked.progress) index.set(step.eventSlug, summary);
  }
  return index;
}

function dateBefore(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() - days);
  return value.toISOString().slice(0, 10);
}

function daysApart(a: string, b: string): number {
  return Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
}

function names(event: ResearchEvent): Set<string> {
  // Identity only: people, institutions, projects. A shared tool never makes
  // two records the same event.
  return new Set(
    [
      ...(event.entities?.people ?? []),
      ...(event.entities?.institutions ?? []),
      ...(event.entities?.projects ?? []),
    ]
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean)
  );
}

function keywords(event: ResearchEvent): Set<string> {
  return new Set(
    `${event.title} ${event.summary}`
      .toLowerCase()
      .match(/[a-z0-9][a-z0-9-]{3,}/g)
      ?.filter((word) => !new Set(["with", "from", "that", "this", "using", "into", "through"]).has(word)) ?? []
  );
}

function overlap(a: Set<string>, b: Set<string>): number {
  let hits = 0;
  for (const item of a) if (b.has(item)) hits += 1;
  return hits;
}

function titleTokens(event: ResearchEvent): Set<string> {
  return new Set(
    event.title
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, " ")
      .split(/\s+/)
      .filter((word) => word.length > 2)
  );
}

function titleSimilarity(a: ResearchEvent, b: ResearchEvent): number {
  const ta = titleTokens(a);
  const tb = titleTokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let hits = 0;
  for (const token of ta) if (tb.has(token)) hits += 1;
  return hits / (ta.size + tb.size - hits);
}

export type { EventCandidate } from "@/lib/event-id";

/** Candidate retrieval is intentionally conservative and dependency-free. */
export function findEventCandidates(
  incoming: ResearchEvent,
  existing: ResearchEvent[],
  limit = 3
): EventCandidate[] {
  const oldest = dateBefore(incoming.date, EVENT_MATCH_LOOKBACK_DAYS);
  const incomingNames = names(incoming);
  const incomingPeople = new Set(
    [
      ...(incoming.entities?.people ?? []),
      ...(incoming.entities?.projects ?? []),
    ]
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean)
  );
  const incomingWords = keywords(incoming);
  const ranked = existing
    .filter((event) => event.date >= oldest && event.slug !== incoming.slug)
    .map((event) => {
      const entityOverlap = overlap(incomingNames, names(event));
      const peopleOverlap = overlap(
        incomingPeople,
        new Set(
          [...(event.entities?.people ?? []), ...(event.entities?.projects ?? [])]
            .map((value) => value.trim().toLowerCase())
            .filter(Boolean)
        )
      );
      const keywordOverlap = overlap(incomingWords, keywords(event));
      const samePaper = Boolean(incoming.paperUrl && event.paperUrl && incoming.paperUrl === event.paperUrl);
      return {
        event,
        entityOverlap,
        peopleOverlap,
        keywordOverlap,
        score: samePaper ? 1 : Math.min(0.95, entityOverlap * 0.35 + keywordOverlap * 0.08),
      };
    })
    .filter((candidate) => candidate.entityOverlap > 0 || candidate.keywordOverlap >= 2 || candidate.score === 1)
    .sort((a, b) => b.score - a.score || b.event.date.localeCompare(a.event.date));
  return dedupeByEventId(ranked, limit);
}

/**
 * Collapse candidates to one per Event id, keeping the highest-ranked record
 * of each line. Applied to EVERY retrieval branch (identity and heuristic) so
 * three records of the same Event can never occupy all top-k slots. Input is
 * expected pre-sorted; the first record of an Event id wins.
 */
export function dedupeByEventId(candidates: EventCandidate[], limit: number): EventCandidate[] {
  const seen = new Set<string>();
  const out: EventCandidate[] = [];
  for (const candidate of candidates) {
    const id = eventIdOf(candidate.event);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(candidate);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Layered CANDIDATE RETRIEVAL ONLY — this function never writes a tracking
 * link. Stable cross-source identity first (arXiv id, DOI, canonical repo,
 * project alias, quoted URL), then the legacy heuristic as fallback. The next
 * pipeline stage decides what a candidate means (follow-up / verification /
 * related / independent); retrieval must not pre-empt that decision.
 *
 * Both retrieval paths are MERGED, never substituted: a paper may quote an
 * identity anchor (so identity retrieval fires) while its own author/title
 * still identifies a different, correct Event. Returning identity hits alone
 * used to drop that correct Event entirely. Merging also keeps this a recall
 * layer — the relation decision stays downstream.
 */
export function findCandidates(
  incoming: ResearchEvent,
  existing: ResearchEvent[],
  limit = 3
): EventCandidate[] {
  const identity = findIdentityCandidates(incoming, existing, limit);
  const heuristic = findEventCandidates(incoming, existing, limit);
  // The two paths' scores are NOT one scale (identity alias=0.55 vs a
  // keyword-only heuristic hit reaching 0.95 from a dozen shared words), and
  // either path on its own can be blind: a paper may cite an identity anchor
  // while its true Event is found only by author/title, and vice versa.
  // INTERLEAVE the ranked paths so each gets representation in top-k, then
  // dedupe by Event id. This keeps identity anchors AND keyword hits in the
  // candidate set without letting one path crowd the other out.
  const merged: EventCandidate[] = [];
  const maxLen = Math.max(identity.length, heuristic.length);
  for (let i = 0; i < maxLen && merged.length < limit * 2; i += 1) {
    if (identity[i]) merged.push(identity[i]);
    if (heuristic[i]) merged.push(heuristic[i]);
  }
  return dedupeByEventId(merged, limit);
}

/**
 * A restatement describes the same outcome again: it adds a Source to the
 * Event but never an Update. The same paper URL is always a restatement;
 * title resemblance only counts for media (news, or a blog reporting a
 * paper-backed result) — a blog that is itself the primary source (a podcast
 * episode, an announcement) is a development, not a re-report.
 */
export function isMediaReport(incoming: ResearchEvent, candidate: ResearchEvent): boolean {
  const samePaper = Boolean(incoming.paperUrl && incoming.paperUrl === candidate.paperUrl);
  if (samePaper) return true;
  if (incoming.sourceType !== "news" && incoming.sourceType !== "blog") return false;
  const candidateIsPaper = Boolean(candidate.paperUrl) || candidate.sourceType === "arxiv";
  if (incoming.sourceType === "blog" && !candidateIsPaper) return false;
  return daysApart(incoming.date, candidate.date) <= 14 && titleSimilarity(incoming, candidate) >= 0.6;
}

const SERIES_PART = /\bpart\s+([0-9]+|[ivx]+)\b/i;

/** "…: Part II" after "…: Part I" of the same named series is one Event's next Update. */
function seriesContinuation(a: ResearchEvent, b: ResearchEvent): boolean {
  const ma = a.title.match(SERIES_PART);
  const mb = b.title.match(SERIES_PART);
  if (!ma || ma[1].toLowerCase() === mb?.[1].toLowerCase()) return false;
  if (!mb && !/^(2|ii)$/i.test(ma[1])) return false;
  const stem = (title: string, at?: number) =>
    title.slice(0, at).toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
  const subject = stem(a.title, ma.index);
  return subject.length > 0 && subject === stem(b.title, mb?.index);
}

const RELATED_CUE =
  /\b(reproduction|reproduces?|reproduced|replication|replicates?|replicated|refutes?|refuted|overturns?|overturned|rebuttal|revisiting|comment on)\b/i;

function titleYears(event: ResearchEvent): Set<string> {
  return new Set(event.title.match(/\b(?:19|20)\d{2}\b/g) ?? []);
}

/** Different named years in the titles mean different editions, not a follow-up. */
function yearClash(a: ResearchEvent, b: ResearchEvent): boolean {
  const ya = titleYears(a);
  const yb = titleYears(b);
  if (ya.size === 0 || yb.size === 0) return false;
  for (const year of ya) if (yb.has(year)) return false;
  return true;
}

function relatedKindOf(event: ResearchEvent): RelatedKind | undefined {
  // Title only: a cue buried in a summary is usually incidental prose.
  const text = event.title;
  if (!RELATED_CUE.test(text)) return undefined;
  if (/\b(refutes?|refuted|overturns?|overturned|rebuttal)\b/i.test(text)) return "overturn";
  if (/\b(reproduction|reproduces?|reproduced|replication|replicates?|replicated)\b/i.test(text)) return "reproduction";
  return "related";
}

function link(
  eventId: string,
  kind: EventUpdateKind,
  relation: EventLink["relation"],
  matchedBy: EventLink["matchedBy"],
  extra?: Partial<EventLink>
): EventLink {
  return { eventId, kind, relation, matchedBy, ...extra };
}

function uniqueEvent(records: ResearchEvent[]): ResearchEvent | undefined {
  const first = records[0];
  return first && records.every((record) => eventIdOf(record) === eventIdOf(first)) ? first : undefined;
}

export interface TrackingReview {
  reason: string;
  candidates: { eventId: string; slug: string; signals: string[] }[];
}

interface LinkOptions {
  materials?: ReadonlyMap<string, RawResearchItem>;
  unpublished?: ResearchEvent[];
  defer?: (event: ResearchEvent, review: TrackingReview) => void;
}

export function recordForMatching(event: ResearchEvent, material?: RawResearchItem): ResearchEvent {
  if (!material) return event;
  return {
    ...event,
    summary: material.abstract ?? "",
    reading: material.reading ?? event.reading,
    significance: "",
    relatedWorks: (material.referenceUrls ?? []).map((url) => ({ title: url, url, relation: "related" })),
  };
}

function traceReport(event: ResearchEvent, known: ResearchEvent[]) {
  const original = event.originalSource;
  if (event.sourceTier !== "S3" || !original) return undefined;
  const key = sourceLinkKey(original.url);
  if (!key) return undefined;
  const analysis = /\b(?:analysis|commentary|opinion|interview|editorial|critique|criticism|reaction|response|q\s*&\s*a)\b/i.test(event.title);
  // An unanchored repository or change log may describe many different releases.
  const mutable = /^github\.com\/[^/]+\/[^/]+(?:\/(?:blob|tree)\/[^/]+\/[^/]+\.md)?$/i.test(key)
    && !new URL(original.url).hash;
  const logRepository = /^(github\.com\/[^/]+\/[^/]+)\/blob\/[^/]+\/(?:history|changes|changelog)\.md$/i.exec(key)?.[1];
  const matches = known.filter((record) => record.sourceTier !== "S3" &&
    (analysis || !mutable || daysApart(event.date, record.date) <= 7) && ([...primaryArtifactUrls(record),
    ...(eventLinkOf(record)?.note?.references.map(({ url }) => url) ?? []),
  ].some((url) => sourceLinkKey(url) === key) || Boolean(logRepository &&
    primaryArtifactUrls(record).some((url) => sourceLinkKey(url) === logRepository))));
  const target = uniqueEvent(matches);
  if (!target) {
    return {
      tracking: link(defaultEventId(event), "initial", "independent", "seed"),
      review: {
        reason: matches.length ? "The original source matches multiple event lines" : "The original source has no matching archived event yet",
        candidates: matches.map((record) => ({ eventId: eventIdOf(record), slug: record.slug, signals: [`original:${original.url}`] })),
      },
    };
  }
  const evidence = { sourceUrl: original.url };
  if (analysis) {
    return { tracking: link(defaultEventId(event), "initial", "related-event", "heuristic", {
      matchedToSlug: target.slug, evidence,
      relatedTo: { eventId: eventIdOf(target), kind: "commentary", reason: "Media analysis cites the original source" },
    }) };
  }
  return { tracking: link(eventIdOf(target), "report", "same-event", "heuristic", {
    matchedToSlug: target.slug, evidence,
    reason: "Reporting links directly to the archived original source",
  }) };
}

async function matchIncomingEvent(event: ResearchEvent, context: ResearchEvent[], material?: RawResearchItem) {
  const known = context.filter((record) => record.slug !== event.slug && record.date <= event.date);
  if (material?.publicationUpdate) {
    const { kind, targetDois } = material.publicationUpdate;
    const candidates = known.filter((record) => record.sourceTier !== "S3" && eventLinkOf(record)?.kind !== "report" &&
      paperDois(record).some((doi) => targetDois.includes(doi)));
    const target = uniqueEvent(candidates);
    if (!target) {
      return {
        tracking: link(defaultEventId(event), "initial", "independent", "seed"),
        review: { reason: "The publisher notice refers to zero or multiple archived event lines",
          candidates: candidates.map((record) => ({ eventId: eventIdOf(record), slug: record.slug, signals: targetDois.map((doi) => `doi:${doi}`) })) },
      };
    }
    const updatedDoi = paperDois(target).find((doi) => targetDois.includes(doi));
    return { tracking: link(eventIdOf(target), kind, "same-event", "heuristic", {
      matchedToSlug: target.slug,
      reason: `Crossref registers an editorial ${kind} of ${updatedDoi}`,
      evidence: { sourceUrl: event.sourceUrl, citedUrl: updatedDoi ? `https://doi.org/${updatedDoi}` : undefined },
    }) };
  }
  if (material?.responseEvidence) {
    const { kind, targetUrl } = material.responseEvidence;
    const key = sourceLinkKey(targetUrl);
    const candidates = known.filter((record) => key && record.sourceTier !== "S3" &&
      (eventLinkOf(record)?.kind ?? "initial") === "initial" && primaryArtifactUrls(record)
        .some((url) => sourceLinkKey(url) === key));
    const target = uniqueEvent(candidates);
    if (!target) {
      return {
        tracking: link(defaultEventId(event), "initial", "independent", "seed"),
        review: { reason: "The cited release does not resolve to one archived event",
          candidates: candidates.map((record) => ({ eventId: eventIdOf(record), slug: record.slug, signals: [`cites:${targetUrl}`] })) },
      };
    }
    const citedUrl = kind === "verification" ? material.referenceUrls?.[0] ?? targetUrl : kind === "followup" ? material.githubUrl ?? targetUrl : targetUrl;
    const evidence = { sourceUrl: event.sourceUrl, citedUrl };
    if (kind !== "response") {
      return { tracking: link(eventIdOf(target), kind, "same-event", "heuristic", { matchedToSlug: target.slug, evidence }) };
    }
    return { tracking: link(defaultEventId(event), "initial", "related-event", "heuristic", {
      matchedToSlug: target.slug,
      relatedTo: { eventId: eventIdOf(target), kind: "response" },
      evidence,
    }) };
  }
  const report = traceReport(event, known);
  if (report) return report;
  const primaryKey = sourceLinkKey(event.sourceUrl);
  const sameSource = !['arxiv', 'conference', 'github'].includes(event.sourceType) && primaryKey &&
    uniqueEvent(context.filter((record) => record.slug !== event.slug && sourceLinkKey(record.sourceUrl) === primaryKey));
  if (sameSource) return { tracking: link(eventIdOf(sameSource), 'report', 'same-event', 'heuristic', {
    matchedToSlug: sameSource.slug, reason: 'The canonical source URL is already archived; supplementary source only',
    evidence: { sourceUrl: event.sourceUrl, citedUrl: sameSource.sourceUrl },
  }) };
  const incomingArxiv = event.sourceType === "arxiv" ? arxivVersionOf(event.sourceUrl) : undefined;
  const papers = event.paperUrl ? known.filter((record) => record.paperUrl === event.paperUrl || (
    incomingArxiv && record.sourceTier !== "S3" && eventLinkOf(record)?.kind !== "report" &&
    [record.paperUrl, record.sourceUrl].some((url) => arxivVersionOf(url)?.id === incomingArxiv.id)
  )) : [];
  const samePaper = uniqueEvent(papers);
  if (samePaper) {
    const version = incomingArxiv?.version ?? 1;
    const previous = Math.max(...papers.flatMap((record) => [record.sourceUrl, record.paperUrl].map(arxivVersionOf)
      .flatMap((work) => work && work.id === incomingArxiv?.id ? [work.version] : [])), 0);
    if (material && previous > 0 && version > previous) {
      const comment = material.abstract?.split("arXiv comment: ").at(1);
      const withdrawn = /\b(?:this\s+(?:paper|submission|article)\s+(?:has been|is|was)\s+withdrawn|withdrawn by (?:the )?authors)\b/i
        .test(comment ?? material.abstract ?? "");
      return { tracking: link(eventIdOf(samePaper), withdrawn ? "retraction" : "followup", "same-event", "heuristic", {
        matchedToSlug: samePaper.slug,
        reason: `arXiv v${version} supersedes archived v${previous}`,
        evidence: { sourceUrl: event.sourceUrl, quote: comment },
      }) };
    }
    return { tracking: link(eventIdOf(samePaper), "report", "same-event", "heuristic", {
      matchedToSlug: samePaper.slug,
      reason: `same paper (${event.paperUrl}); supplementary source`,
    }) };
  }

  const evidence = recordForMatching(event, material);
  const candidates = findCandidates(evidence, known);
  const decision = await classifyRelation(evidence, candidates, { rulesOnly: true });
  if (decision.relation !== "independent" && papers.length === 0) {
    const tracking = decisionToLink(decision, event);
    if (event.sourceTier === "S3" && tracking.relation === "same-event" && tracking.kind !== "report") {
      return {
        tracking: link(defaultEventId(event), "initial", "independent", "seed"),
        review: {
          reason: "A media report needs the original artifact before it can support a timeline update",
          candidates: candidates.map(({ event, signals }) => ({ eventId: eventIdOf(event), slug: event.slug, signals: signals ?? [] })),
        },
      };
    }
    const target = candidates.find((candidate) => eventIdOf(candidate.event) === decision.targetEventId);
    const refs = [...(material?.referenceUrls ?? []), ...[...evidence.summary.matchAll(/https?:\/\/[^\s"'<>\])]+/g)]
      .map(([url]) => url.replace(/[.,;]+$/, ""))];
    const citedUrl = target && refs.find((url) => {
      const repo = /^https:\/\/github\.com\/([^/]+\/[^/#?]+)(?:\/|$)/i.exec(url)?.[1]?.toLowerCase();
      return target.signals?.some((signal) => signal.startsWith("repo:") && repo === signal.slice(5)) ||
        [target.event.sourceUrl, target.event.paperUrl].some((primary) =>
          primary && sourceLinkKey(primary) === sourceLinkKey(url));
    });
    if (material && event.sourceUrl && (decision.evidenceQuote || citedUrl)) {
      tracking.evidence = { sourceUrl: event.sourceUrl, quote: decision.evidenceQuote?.slice(0, 320), citedUrl };
    }
    return { tracking };
  }

  if (papers.length > 0 || decision.ambiguous || candidates.some((candidate) =>
    candidate.signals?.some((signal) => signal.startsWith("collection-hint:"))
  )) {
    return {
      tracking: link(defaultEventId(event), "initial", "independent", "seed"),
      review: {
        reason: papers.length ? "The same paper points to multiple event lines" : decision.ambiguous
          ? decision.reason : "A possible release reference needs a more specific citation",
        candidates: candidates.map((candidate) => ({
          eventId: eventIdOf(candidate.event), slug: candidate.event.slug, signals: candidate.signals ?? [],
        })),
      },
    };
  }

  const episode = uniqueEvent(known.filter((record) =>
    !yearClash(event, record) && seriesContinuation(event, record)
  ));
  if (episode && event.sourceTier !== "S3") {
    return { tracking: link(eventIdOf(episode), "followup", "same-event", "heuristic", {
      matchedToSlug: episode.slug,
      reason: `next numbered entry in the same series: ${event.title}`,
    }) };
  }

  const relatedKind = relatedKindOf(event);
  const related = relatedKind && findEventCandidates(event, known).filter((candidate) =>
    candidate.peopleOverlap > 0 && titleSimilarity(event, candidate.event) >= 1 / 6 && !yearClash(event, candidate.event)
  );
  if (relatedKind && related && related.length === 1) {
    const target = related[0].event;
    return { tracking: link(defaultEventId(event), "initial", "related-event", "heuristic", {
      matchedToSlug: target.slug,
      relatedTo: { eventId: eventIdOf(target), kind: relatedKind, reason: event.title },
      reason: "explicit title cue with matching subject and contributor",
    }) };
  }

  const project = mentionedProject(event);
  const oldest = dateBefore(event.date, EVENT_MATCH_LOOKBACK_DAYS);
  const member = project && known.find((record) =>
    record.date >= oldest && eventLinkOf(record)?.projectId === project.id
  );
  if (project && member) {
    return { tracking: link(defaultEventId(event), "initial", "same-project", "heuristic", {
      matchedToSlug: member.slug,
      projectId: project.id,
      reason: `new result under ${project.name}`,
    }) };
  }
  return { tracking: decisionToLink(decision, event) };
}

/**
 * Hard contract: every stored record must carry a valid tracking link.
 * Invalid enum values, an empty event id or a missing link are rejected so a
 * bad record can never enter the archive and silently break event grouping.
 */
export function assertValidTracking(event: ResearchEvent): void {
  const t = event.tracking;
  if (!t || typeof t.eventId !== "string" || !t.eventId.trim())
    throw new Error(`[tracking] record ${event.slug} has no valid tracking eventId`);
  if (!(EVENT_RELATIONS as readonly string[]).includes(t.relation))
    throw new Error(`[tracking] record ${event.slug} has invalid relation "${t.relation}"`);
  if (!(EVENT_UPDATE_KINDS as readonly string[]).includes(t.kind))
    throw new Error(`[tracking] record ${event.slug} has invalid kind "${t.kind}"`);
}

/**
 * Route an incoming record through the four relations. Curated choices stay
 * untouched; only same-event appends an Update, same-project creates a new
 * Event under a Project, related-event draws an edge, and everything else
 * stays independent. Every returned record satisfies assertValidTracking.
 */
export async function linkIncomingEvents(
  incoming: ResearchEvent[],
  existing: ResearchEvent[],
  options: LinkOptions = {}
): Promise<ResearchEvent[]> {
  const context = new Map(existing.map((event) => [event.slug, event]));
  const unpublished = new Map(options.unpublished?.map((event) => [event.slug, event]));
  // Feeds often return newest first. Within a batch, a follow-up should be
  // able to see its initial record even if that record arrived later in the list.
  const chronological = incoming.map((event, index) => ({ event, index }))
    .sort((a, b) => a.event.date.localeCompare(b.event.date));
  const linked: { event: ResearchEvent; index: number }[] = [];
  for (const { event, index } of chronological) {
    // A refreshed source object may omit tracking. Reuse the persisted link
    // for that slug before considering any newly discovered candidates.
    const stored = context.get(event.slug);
    const material = options.materials?.get(event.slug);
    const previouslyTraced = sourceLinkKey(stored?.originalSource?.url) === sourceLinkKey(event.originalSource?.url);
    const metadataUpdate = material?.publicationUpdate && stored?.provenance !== "curated" && eventLinkOf(stored ?? event)?.matchedBy !== "curated";
    const archived = event.tracking ?? (previouslyTraced && !metadataUpdate ? stored?.tracking : undefined);
    if (needsOriginalSource(event) && archived?.matchedBy !== 'curated' && event.provenance !== 'curated') {
      options.defer?.(event, {reason: 'A media lead needs a readable report and a verified original artifact', candidates: []});
      continue;
    }
    const result = archived ? { tracking: archived } : await matchIncomingEvent(event,
      [...unpublished.values()].filter((item) => !context.has(item.slug)).concat([...context.values()]),
      material
    );
    const { tracking } = result;
    const target = tracking.relatedTo?.eventId ?? (tracking.relation === "same-event" ? tracking.eventId : undefined);
    const review = result.review ?? (target && options.defer && ![...context.values()].some((item) => eventIdOf(item) === target)
      ? {
          reason: "The target event is awaiting publication",
          candidates: [{ eventId: target, slug: tracking.matchedToSlug ?? "", signals: [] }],
        }
      : undefined);
    if (review && options.defer) {
      options.defer(event, review);
      unpublished.set(event.slug, event);
      continue;
    }
    const related = new Map(event.relatedWorks.map((work) => [work.url, work]));
    if (tracking.relation !== 'same-event') for (const url of material?.referenceUrls ?? []) {
      const key = sourceLinkKey(url);
      const cited = key && [...context.values()].find((record) => record.slug !== event.slug &&
        primaryArtifactUrls(record).some((primary) => sourceLinkKey(primary) === key));
      if (cited && !related.has(url)) related.set(url, { title: cited.title, url, relation: 'related' });
    }
    const withLink = { ...event, tracking, relatedWorks: [...related.values()] };
    assertValidTracking(withLink);
    linked.push({ event: withLink, index });
    context.set(event.slug, withLink);
  }
  return linked.sort((a, b) => a.index - b.index).map(({ event }) => event);
}
