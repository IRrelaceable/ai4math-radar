import fs from "node:fs";
import path from "node:path";
import { runPipeline } from "@/agents/researchTracker/tracker";
import { SeedStore } from "@/lib/db/seedStore";
import { curatedEventLinks } from "@/data/seed/event-links";
import { eventIdOf } from "@/lib/event-id";
import { arxivVersionOf } from "@/lib/utils";
import { createAhmStatementsSource, createEventResponseSearch, publicResponseSources } from "@/lib/sources/eventResponses";
import { linkIncomingEvents } from "@/lib/tracking";
import type { ResearchEvent } from "@/types";
import { traceNewsItems } from '@/lib/sources/newsTrace';
import { OFFICIAL_SOURCE_DEFINITIONS, createOfficialSource } from "@/lib/sources/catalog";

// Read-only live discovery from initial records. Reviewed later URLs are
// consulted only after adapters return their results.
async function main() {
  process.env.LLM_PROVIDER = "mock";
  const all = await new SeedStore().listEvents();
  const root = "event-evt-openai-math-release";
  const release = all.find(({ slug }) => slug === "openai-math-manuscript-collection-release")!;
  const roots = all.filter(({ slug }) => [
    release.slug, "openai-navier-stokes-finite-time-blow-up",
    "deepseek-prover-large-scale-synthetic-data",
  ].includes(slug));
  const expected = all.filter((record) => {
    const link = curatedEventLinks[record.slug];
    return link && (link.relatedTo?.eventId === root || (link.eventId === root && link.kind !== "initial")) &&
      record.sourceType !== "github";
  });
  const expectedHosts = new Set(expected.map(({ sourceUrl }) => new URL(sourceUrl).hostname));
  const definitions = OFFICIAL_SOURCE_DEFINITIONS.filter(({ url, id }) =>
    id !== "ahm-statements" && expectedHosts.has(new URL(url).hostname));
  // arXiv rate-limits bursts; the audit needs the same retry budget as a real
  // sync or a transient 429 would erase otherwise valid discovery coverage.
  const sources = [createEventResponseSearch(() => roots, { retryBudgetMs: 180_000 }), createAhmStatementsSource(), ...publicResponseSources,
    ...definitions.map((definition) => createOfficialSource(definition))]
    .filter(({ id }) => !process.argv.includes('--skip-arxiv') || id !== 'event-response-search');
  const collected = await Promise.allSettled(sources.map(async (source) => {
    const started = Date.now();
    try {
      const items = await source.fetchRecent({ limit: 100, since: release.date });
      console.log(`SOURCE ${source.id}: ${items.length} items, ${Date.now() - started}ms`);
      return { source: source.id, items };
    } catch (error) { console.log(`SOURCE ${source.id}: failed, ${Date.now() - started}ms | ${error}`); throw error; }
  }));
  const diagnostics = collected.map((result, index) => result.status === "fulfilled"
    ? { source: result.value.source, count: result.value.items.length }
    : { source: sources[index].id, error: String(result.reason) });
  const raw = await traceNewsItems(collected.flatMap((result) => result.status === "fulfilled" ? result.value.items : []), roots);
  const key = (url: string) => arxivVersionOf(url)?.id ?? url.replace(/\/$/, '');
  fs.mkdirSync(path.resolve('.cache'), { recursive: true });
  fs.writeFileSync(path.resolve('.cache', 'coverage-discovered-materials.json'), JSON.stringify(raw, null, 2), 'utf8');
  const bySource = new Map(raw.filter(({ url }) => url).map((item) => [key(item.url!), item]));
  const rows = [];
  for (const record of expected) {
    const material = bySource.get(key(record.sourceUrl));
    const expectedLink = curatedEventLinks[record.slug];
    let actual: ResearchEvent | undefined;
    let stage = "not-found";
    let reason: string | undefined;
    if (material) {
      const result = await runPipeline([material], []);
      const incoming = result.accepted.map((event) => ({ ...event, id: `audit-${event.id}`, slug: `audit-${event.slug}`, tracking: undefined }));
      const materials = new Map(incoming.map((event) => [event.slug, material]));
      const held: string[] = [];
      [actual] = await linkIncomingEvents(incoming, roots, {
        materials, defer: (_, review) => { held.push(review.reason); },
      });
      stage = held.length ? "held" : actual ? "linked" : "rejected";
      reason = held[0] ?? result.rejected[0]?.reason;
    }
    const target = actual?.tracking?.relatedTo?.eventId ?? actual?.tracking?.eventId;
    const kind = actual?.tracking?.relatedTo ? "related" : actual?.tracking?.kind;
    const expectedKind = expectedLink.relatedTo ? "related" : expectedLink.kind;
    const correct = target === root && kind === expectedKind;
    const configuredSources = sources.filter((source) => source.id === "event-response-search"
      ? record.sourceType === "arxiv"
      : definitions.some((definition) => definition.id === source.id &&
        new URL(definition.url).hostname === new URL(record.sourceUrl).hostname) ||
        (source.id === "ahm-statements" && new URL(record.sourceUrl).hostname === "www.ahmath.org") ||
        (source.id === "agmai-responses" && new URL(record.sourceUrl).hostname === "agmai.org") ||
        (source.id === "mathvet-review" && new URL(record.sourceUrl).hostname === "math.vet")
    ).map(({ id }) => id);
    rows.push({ slug: record.slug, url: record.sourceUrl, sourceType: record.sourceType, stage, configuredSources, expected: expectedKind,
      actual: kind, target, correct, reason, references: material?.referenceUrls });
    console.log(`${correct ? "PASS" : "GAP"} ${stage} ${record.slug}${reason ? ` | ${reason}` : ""}`);
  }
  const report = { checkedAt: new Date().toISOString(), skippedArxiv: process.argv.includes('--skip-arxiv'), discovery: diagnostics, materialCount: raw.length,
    expectedCount: rows.length, correctCount: rows.filter(({ correct }) => correct).length, rows };
  const destination = path.resolve(".cache", process.argv.includes('--skip-arxiv') ? 'coverage-722-web.json' : "coverage-722.json");
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ discovery: diagnostics, correct: report.correctCount, expected: rows.length, report: destination }));
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
