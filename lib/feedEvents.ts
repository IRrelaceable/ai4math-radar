import type { ListEvent } from "@/types";

export function latestActivityDate(event: ListEvent): string {
  return event.latestUpdate?.date ?? event.date;
}

export function feedEventGroups(records: ListEvent[]): { event: ListEvent; records: ListEvent[] }[] {
  const groups = new Map<string, ListEvent[]>();
  for (const record of records) {
    if (record.tracking?.kind === "report") continue;
    const key = record.trackingSummary?.eventId ?? record.tracking?.eventId ?? record.id;
    const members = groups.get(key);
    if (members) members.push(record);
    else groups.set(key, [record]);
  }

  return [...groups.values()].map((members) => {
    members.sort((a, b) => a.date.localeCompare(b.date) || a.slug.localeCompare(b.slug));
    const first = members.find(({ tracking }) => !tracking || tracking.kind === "initial") ?? members[0];
    const newest = members.findLast(({ tracking, date }) =>
      date >= first.date && tracking && tracking.kind !== "initial" && tracking.kind !== "report"
    );
    const kind = newest?.tracking?.kind;
    const latestUpdate = newest && newest !== first && kind && kind !== "initial" && kind !== "report"
      ? { slug: newest.slug, date: newest.date, title: newest.title, kind } : undefined;
    return { event: latestUpdate ? { ...first, latestUpdate } : first, records: members };
  }).sort((a, b) => latestActivityDate(b.event).localeCompare(latestActivityDate(a.event)) ||
    a.event.slug.localeCompare(b.event.slug));
}
