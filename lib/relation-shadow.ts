import { classifyRelation } from "@/lib/relation-classifier";
import { eventIdOf, eventLinkOf, findCandidates, recordForMatching } from "@/lib/tracking";
import type { RawResearchItem, ResearchEvent } from "@/types";

export async function observeTrackingRelations(
  incoming: ResearchEvent[],
  currentAssignments: ResearchEvent[],
  existing: ResearchEvent[],
  materials?: ReadonlyMap<string, RawResearchItem>,
) {
  const assignmentsBySlug = new Map(currentAssignments.map((record) => [record.slug, record]));
  const context = new Map(existing.map((record) => [record.slug, record]));
  const rows = [];
  for (const record of [...incoming].sort((a, b) => a.date.localeCompare(b.date))) {
    const assigned = assignmentsBySlug.get(record.slug);
    const current = assigned ? eventLinkOf(assigned) : undefined;
    const material = materials?.get(record.slug);
    const incoming = recordForMatching(record, material);
    const candidates = findCandidates(incoming, [...context.values()].filter((event) =>
      event.slug !== record.slug && event.date <= record.date
    ));
    const proposed = await classifyRelation(incoming, candidates, { rulesOnly: true });
    const currentTarget = current?.relation === "related-event"
      ? current.relatedTo?.eventId
      : current?.relation === "same-event" ? current.eventId : undefined;
    rows.push({
      slug: record.slug,
      title: record.title,
      date: record.date,
      sourceUrl: record.sourceUrl,
      candidates: candidates.map((candidate) => ({
        eventId: eventIdOf(candidate.event),
        slug: candidate.event.slug,
        title: candidate.event.title,
        score: candidate.score,
        signals: candidate.signals ?? [],
        entityOverlap: candidate.entityOverlap,
        keywordOverlap: candidate.keywordOverlap,
      })),
      current: current && {
        relation: current.relation,
        kind: current.kind,
        targetEventId: currentTarget,
        matchedBy: current.matchedBy,
        reason: current.reason,
      },
      proposed,
      evidenceOrigin: proposed.evidenceQuote === record.title ? "event title" :
        proposed.evidenceQuote ? (material ? "original source excerpt" : "event summary or significance") : undefined,
      agrees: Boolean(current && current.relation === proposed.relation &&
        current.kind === proposed.updateKind && currentTarget === proposed.targetEventId),
    });
    // Later items may see earlier records as they were actually assigned.
    // Proposed links never enter this context or the archive.
    context.set(record.slug, assigned ?? record);
  }
  return rows;
}
