import { expect, it, vi } from "vitest";
import { events } from "@/data/seed/events";
import { buildTrackedEvents, linkIncomingEvents, updatesOf } from "@/lib/tracking";
import { eventIdOf, isExternalResponse } from "@/lib/event-id";
import { eventResponseQuery, parseAgmaiResponses, parseAhmStatements, parseMathVetReview, readArxivResponseEvidence } from "./eventResponses";
import { mergeEvents } from "@/lib/db/seedStore";
import { applyTrustModel } from "@/lib/verification";
import type { RawResearchItem, ResearchEvent } from "@/types";

it("connects a dated institutional response and a version-specific review to the release with different roles", async () => {
  const [response] = parseAgmaiResponses(`
    <h2 id="openai-release">On OpenAI&#8217;s Release of Mathematical Results</h2>
    <p>October 6, 2026.</p><p>OpenAI released a collection of mathematical results.</p>
    <h2 id="other">Recommendation on an unrelated result</h2><p>October 26, 2026.</p>`);
  const [audit] = parseMathVetReview(`<main><h1>Lean fidelity review</h1>
    <p>Review of <a href="https://github.com/openai/math">openai/math</a> at
    <a href="https://github.com/openai/math/tree/4eaee875">4eaee875</a>.</p>
    <p>Regenerated</p><p>2026-11-01</p><h2>Methods</h2></main>`);
  expect(response).toMatchObject({ url: "https://agmai.org/#openai-release", publishedAt: "2026-10-06" });
  expect(audit.referenceUrls).toEqual(["https://github.com/openai/math/tree/4eaee875"]);
  const initial = events.find(({ slug }) => slug === "openai-math-manuscript-collection-release")!;
  const toEvent = (raw: RawResearchItem): ResearchEvent => ({
    id: raw.id, slug: raw.id, title: raw.title, summary: raw.abstract ?? "", significance: "", date: raw.publishedAt!,
    sourceType: raw.sourceType!, sourceTier: raw.sourceTier, sourceUrl: raw.url!, authors: [], relatedWorks: [],
    createdAt: "", updatedAt: "",
  });
  const materials = new Map([response, audit].map((raw) => [raw.id, raw]));
  const linked = await linkIncomingEvents([toEvent(response), toEvent(audit)], [initial], { materials });
  expect(linked[0].tracking).toMatchObject({ kind: "initial", relatedTo: { kind: "response" } });
  expect(linked[1].tracking).toMatchObject({ kind: "verification", evidence: { citedUrl: audit.referenceUrls![0] } });
  const release = buildTrackedEvents([initial, ...linked]).find(({ id }) => id === linked[1].tracking!.eventId)!;
  expect(updatesOf(release).map(({ kind }) => kind)).toEqual(["verification", "initial"]);
  expect(release.relations.filter((edge) => isExternalResponse(edge, release.id))).toHaveLength(1);
  expect(await linkIncomingEvents([toEvent(response)], [], { materials, defer: () => {} })).toEqual([]);
});

it("separates dated statements on the same AHM page and connects each to its own release", async () => {
  const items = parseAhmStatements(`<main>
    <h4>AHM Statement on the Announced Proof of the Riemann Hypothesis</h4><p>Today, November 20, 2026, a mathematician at Anthropic made an announcement.</p>
    <h4>AHM Statement on OpenAI’s October 6 Release of Mathematical Documents</h4><p>Yesterday, on October 6th, 2026, OpenAI published its collection.</p>
    <h4>AHM Statement on an undated topic</h4><p>This document has no date.</p></main>`);
  expect(items.map(({ publishedAt }) => publishedAt)).toEqual(["2026-11-20", "2026-10-07"]);
  expect(new Set(items.map(({ url }) => url)).size).toBe(2);
  const incoming = items.map((raw, i): ResearchEvent => ({
    id: `statement-${i}`, slug: `statement-${i}`, title: raw.title, summary: raw.abstract ?? "", significance: "",
    sourceType: "policy", sourceUrl: raw.url!, sourceTier: "S4", date: raw.publishedAt!, authors: [], relatedWorks: [], createdAt: "", updatedAt: "",
  }));
  const archived = events.filter((event) => ["https://alpo.ge/remark.pdf", "https://github.com/openai/math"].includes(event.sourceUrl));
  const linked = await linkIncomingEvents(incoming, archived, { materials: new Map(incoming.map(({ slug }, i) => [slug, items[i]])) });
  expect(linked.map((event) => event.tracking?.relatedTo?.eventId)).toEqual(["event-evt-alpoge-riemann-hypothesis-claim", "event-evt-openai-math-release"]);
  expect(mergeEvents(linked, []).map(({ slug }) => slug)).toEqual(incoming.map(({ slug }) => slug));
});

it("uses cited artifacts to separate a Navier–Stokes audit from a publisher's DeepSeek release", async () => {
  const archived = events.filter((record) => ["event-evt-openai-navier-stokes-blow-up", "event-deepseek-prover"].includes(eventIdOf(record)));
  const query = eventResponseQuery(archived);
  expect(query).toContain('ti:"deepseek prover"');
  expect(query).toContain('ti:"navier stokes"');
  const repoPin = "https://github.com/openai/NavierStokesAndEuler/tree/f9e8bc5b38b6e212696e8a30e3e91517af887bbd";
  const audit = await readArxivResponseEvidence({
    id: "audit", source: "arXiv", sourceType: "arxiv", url: "https://arxiv.org/abs/2610.08144",
    title: "Navier-Stokes lost in translation", abstract: "We show that the formalised Lean proof does not correspond to the NL proof of blow-up of solutions to the Navier-Stokes equations.",
    publishedAt: "2026-10-06",
  }, archived, async () => new Response(`<article><p>Audited commit <a href="${repoPin}">f9e8bc5</a>.</p></article>`));
  const release = await readArxivResponseEvidence({
    id: "release", source: "arXiv", sourceType: "arxiv", url: "https://arxiv.org/abs/2504.21801",
    title: "DeepSeek-Prover-V2: Advancing Formal Mathematical Reasoning", abstract: "We introduce DeepSeek-Prover-V2, an open-source model designed for formal theorem proving in Lean 4.",
    publishedAt: "2025-04-30",
  }, archived, async () => new Response('<article><a href="https://github.com/deepseek-ai/DeepSeek-Prover-V2">Authors’ repository</a><div class="ltx_abstract">Abstract</div></article>'));
  const incoming = [audit, release].map((raw): ResearchEvent => ({
    id: raw.id, slug: raw.id, title: raw.title, summary: raw.abstract ?? "", significance: "", sourceType: "arxiv",
    sourceUrl: raw.url!, paperUrl: raw.url!, githubUrl: raw.githubUrl, date: raw.publishedAt!, authors: [], relatedWorks: [], createdAt: "", updatedAt: "",
  }));
  const targets = archived.filter((event) => !incoming.some(({ sourceUrl }) => sourceUrl === event.sourceUrl));
  const materials = new Map([audit, release].map((item) => [item.id, item]));
  const linked = await linkIncomingEvents(incoming, targets, { materials });
  expect(linked[0].tracking).toMatchObject({ kind: "verification", eventId: "event-evt-openai-navier-stokes-blow-up", evidence: { citedUrl: repoPin } });
  expect(linked[1].tracking).toMatchObject({ kind: "followup", eventId: "event-deepseek-prover" });
  const defer = vi.fn();
  const weak = { ...audit, abstract: "We use the repository as a benchmark and did not audit its proof." };
  const [sameSubject] = await linkIncomingEvents([incoming[0]], targets, { materials: new Map([[weak.id, weak]]), defer });
  expect(sameSubject?.tracking?.kind).not.toBe("verification");
});

it("searches for a first follow-up to releases with their own primary repository", () => {
  const example = events.find(({ slug }) => slug === "openai-math-manuscript-collection-release")!;
  const first = { ...example, slug: "first", id: "first", sourceUrl: "https://github.com/lab/new-release", tracking: undefined };
  const external = { ...first, slug: "external", id: "external", sourceType: "arxiv" as const,
    sourceUrl: "https://arxiv.org/abs/2611.00001", githubUrl: "https://github.com/lab/another-project" };
  const initialRecords = events.filter(({ slug }) => [
    "openai-navier-stokes-finite-time-blow-up",
    "deepseek-prover-large-scale-synthetic-data",
  ].includes(slug)).map(applyTrustModel);
  const query = eventResponseQuery([first, applyTrustModel(external), ...initialRecords]);
  expect(query).toContain('abs:"lab/new-release"');
  expect(query).toContain('ti:"navier stokes"');
  const releaseQuery = eventResponseQuery([applyTrustModel(example)]);
  expect(releaseQuery).toContain('abs:"722 manuscripts"');
  expect(releaseQuery).toContain('abs:"AI-generated mathematics"');
  expect(releaseQuery).toContain('abs:openai AND abs:"crossing number"');
  expect(releaseQuery).toContain('abs:openai AND abs:"collaborated with OpenAI"');
  expect(query).toContain('ti:"deepseek prover"');
  expect(query).not.toContain("another-project");
});

it.each(["https://github.com/openai/math", "https://github.com/openai/math/tree/adc7f12"])(
  "retains full-text citation %s from a research paper whose abstract has no audit cue", async (cited) => {
  const original = events.find(({ slug }) => slug === "openai-math-manuscript-collection-release")!;
  const raw: RawResearchItem = {
    id: "proof-style", title: "Structural features of AI-assisted mathematical proofs",
    source: "arXiv", sourceType: "arxiv", url: "https://arxiv.org/abs/2611.08412",
    abstract: "We compare mathematical manuscripts released by OpenAI with human-written papers.",
    publishedAt: "2026-11-05",
  };
  const enriched = await readArxivResponseEvidence(raw, [original], async () => new Response(
    `<article><p>The corpus is available at <a href="${cited}">the original release</a>.</p>
    <p>Other code <a href="https://github.com/openai/math-tools">unrelated repository</a>.</p></article>`
  ));
  expect(enriched.referenceUrls).toEqual([cited]);
  const incoming: ResearchEvent = {
    id: raw.id, slug: raw.id, title: raw.title, summary: raw.abstract!, significance: "",
    sourceType: "arxiv", sourceUrl: raw.url!, paperUrl: raw.url!, date: raw.publishedAt!,
    authors: [], relatedWorks: [], createdAt: "", updatedAt: "",
  };
  const [linked] = await linkIncomingEvents([incoming], [original], { materials: new Map([[raw.id, enriched]]) });
  expect(linked.tracking).toMatchObject({
    kind: "initial", relation: "related-event",
    relatedTo: { eventId: eventIdOf(original) },
    evidence: { citedUrl: cited },
  });
  const unavailable = await readArxivResponseEvidence(raw, [original], async () => new Response(null, { status: 404 }));
  expect(unavailable.referenceUrls).toBeUndefined();
});

it("recovers plain-text release citations in arXiv HTML and carries the target taxonomy", async () => {
  const original = events.find(({ slug }) => slug === "openai-math-manuscript-collection-release")!;
  const raw: RawResearchItem = {
    id: "crossing", title: "Crossing Numbers of Complete Graphs: the independent odd crossing number",
    source: "arXiv", sourceType: "arxiv", url: "https://arxiv.org/abs/2611.21516",
    abstract: "We show that the Harary--Hill bound and the Zarankiewicz bound, both recently established by OpenAI, also hold for the independent odd crossing number.",
    publishedAt: "2026-11-16",
  };
  const cited = "https://github.com/openai/math/tree/main/preprints/The-crossing-number-of-complete-graphs-September-23-2026";
  const enriched = await readArxivResponseEvidence(raw, [original], async () => new Response(
    `<article><p>Prior results are at github.com/openai/math/tree/main/preprints/The-crossing-number-of-complete-graphs-September-23-2026 and github.com/openai/math/blob/main/preprints/The-crossing-number-of-complete-bipartite-graphs-September-23-2026.</p></article>`
  ));
  expect(enriched.referenceUrls).toContain(cited);
  expect(enriched.researchArea).toBe(original.researchArea);
});
