/**
 * Event-id derivation and link lookup, factored out of lib/tracking so both
 * the tracking pipeline and the identity matcher can share one definition
 * without a circular import. Pure functions only.
 */

import type { EventLink, EventRelationEdge, ResearchEvent } from "@/types";
import { curatedEventLinks } from "@/data/seed/event-links";

/** A retrieved candidate Event and the evidence that produced it. */
export interface EventCandidate {
  event: ResearchEvent;
  score: number;
  entityOverlap: number;
  peopleOverlap: number;
  keywordOverlap: number;
  /** Identity evidence that produced this candidate (identity matcher only). */
  signals?: string[];
};

/** Five years covers a research programme without treating the whole archive as one candidate pool. */
export const EVENT_MATCH_LOOKBACK_DAYS = 365 * 5;

/** Stable even before an old record is explicitly migrated into event data. */
export function defaultEventId(event: Pick<ResearchEvent, "id">): string {
  return `event-${event.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
}

export function eventLinkOf(
  event: Pick<ResearchEvent, "id" | "slug" | "tracking">
): EventLink | undefined {
  // A human-reviewed curated link is an editorial decision about Event
  // membership and outranks a stored link. Ingested records carry a default
  // standalone link from the pipeline; without this precedence a curated
  // release line could never regroup them without rewriting stored data.
  return curatedEventLinks[event.slug] ?? event.tracking;
}

export function eventIdOf(
  event: Pick<ResearchEvent, "id" | "slug" | "tracking">
): string {
  return eventLinkOf(event)?.eventId ?? defaultEventId(event);
}

/** Primary artifacts identify a result. Referenced repositories remain context. */
export function primaryArtifactUrls(event: ResearchEvent): string[] {
  const urls = [event.sourceUrl, event.paperUrl].filter((url): url is string => Boolean(url));
  if (!event.githubUrl) return urls;
  const repo = /^https:\/\/github\.com\/[^/]+\/([^/#?]+)/i.exec(event.githubUrl)?.[1];
  const normalized = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
  const name = repo ? normalized(repo) : "";
  const confirmed = event.sources?.some((source) =>
    source.role === "original-artifact" && source.url === event.githubUrl);
  if (confirmed || (name.length >= 6 && normalized(event.title).includes(name))) urls.push(event.githubUrl);
  return urls;
}

/** Supplementary sources retain detail URLs and appear inside their event line. */
export function isEventRecord(event: ResearchEvent): boolean {
  return eventLinkOf(event)?.kind !== "report";
}

export function isExternalResponse(edge: EventRelationEdge, eventId: string): boolean {
  return edge.toEventId === eventId && ["response", "commentary", "overturn"].some((kind) => edge.kind === kind);
}
