import { expect, it } from "vitest";
import { feedEventGroups, latestActivityDate } from "@/lib/feedEvents";
import type { EventUpdateKind, ListEvent } from "@/types";

function record(slug: string, date: string, eventId: string, kind: EventUpdateKind): ListEvent {
  return {
    id: slug, slug, title: slug, date, summary: "", significance: "", sourceUrl: "", authors: [],
    trackingSummary: { eventId, count: 1 }, facets: { math: [] },
    tracking: { eventId, kind, relation: kind === "initial" ? "independent" : "same-event", matchedBy: "seed" },
  };
}

it("keeps the first card, advances it on corrections and ignores newer repeat coverage", () => {
  const first = record("first", "2026-10-01", "one", "initial");
  const correction = record("withdrawal", "2026-11-15", "one", "correction");
  const report = record("repeat-coverage", "2026-11-22", "one", "report");
  const other = record("independent-paper", "2026-11-20", "two", "initial");
  other.tracking = { ...other.tracking!, relation: "related-event", relatedTo: { eventId: "one", kind: "related" } };

  const groups = feedEventGroups([report, correction, other, first]);
  expect(groups.map(({ event }) => event.slug)).toEqual([other.slug, first.slug]);
  expect(groups[1].records.map(({ slug }) => slug)).toEqual([first.slug, correction.slug]);
  expect(groups[1].event.latestUpdate).toEqual({ slug: correction.slug, title: correction.title, date: correction.date, kind: "correction" });
  expect(latestActivityDate(groups[1].event)).toBe(correction.date);
  expect(groups[1].event.date).toBe(first.date);
});
