import assert from "node:assert/strict";
import { runPipeline } from "@/agents/researchTracker/tracker";
import { curatedEventLinks } from "@/data/seed/event-links";
import { events } from "@/data/seed/events";
import { eventIdOf } from "@/lib/event-id";
import { OFFICIAL_SOURCE_DEFINITIONS } from "@/lib/sources/catalog";
import { createAhmStatementsSource, createEventResponseSearch } from "@/lib/sources/eventResponses";
import { traceNewsItems } from "@/lib/sources/newsTrace";
import { createRssSource } from "@/lib/sources/rss";
import { buildTrackedEvents, linkIncomingEvents, updatesOf } from "@/lib/tracking";
import { applyTrustModel } from "@/lib/verification";
import { detectWatchChanges, judgeWatchChange, watchChangeToEvent } from "@/lib/watch";
import { planWatchTargets } from "@/lib/watch/targets";
import type { EventUpdateKind } from "@/types";
import {
  alphaNotice, auditPin, deepseekRepo, fetchCoverageFixture, history, releaseNotice,
  report, statementUrl, unsupportedAudit,
} from "./replay-coverage-fixtures";

const release = "event-evt-openai-math-release";
const navier = "event-evt-openai-navier-stokes-blow-up";
const deepseek = "event-deepseek-prover";
const riemann = "event-evt-alpoge-riemann-hypothesis-claim";
const firstSlugs = [
  "openai-math-manuscript-collection-release",
  "openai-navier-stokes-finite-time-blow-up",
  "deepseek-prover-large-scale-synthetic-data",
  "levent-alpoge-announces-claimed-lean-proof-riemann-hypothesis",
];
const correctionUrl = `${history}#october-7-2026`;

const expected: {
  label: string;
  url: string;
  eventId: string;
  kind: EventUpdateKind | "response" | "held";
  evidence?: string;
}[] = [
  { label: "722 official correction", url: correctionUrl, eventId: release, kind: "correction", evidence: correctionUrl },
  { label: "722 Retraction Watch coverage", url: report, eventId: release, kind: "report", evidence: history },
  { label: "722 AHM statement", url: statementUrl(releaseNotice), eventId: release, kind: "response", evidence: "https://github.com/openai/math" },
  { label: "Navier–Stokes independent audit", url: "https://arxiv.org/abs/2610.08144", eventId: navier, kind: "verification", evidence: auditPin },
  { label: "DeepSeek-Prover V1.5", url: "https://arxiv.org/abs/2408.08152", eventId: deepseek, kind: "followup", evidence: `${deepseekRepo}-V1.5` },
  { label: "DeepSeek-Prover V2", url: "https://arxiv.org/abs/2504.21801v2", eventId: deepseek, kind: "followup", evidence: `${deepseekRepo}-V2` },
  { label: "Riemann hypothesis announcement response", url: statementUrl(alphaNotice), eventId: riemann, kind: "response", evidence: "https://alpo.ge/remark.pdf" },
  { label: "Reference-only counterexample", url: `https://arxiv.org/abs/${unsupportedAudit}`, eventId: `event-evt_arxiv-${unsupportedAudit.replace(".", "-")}`, kind: "initial" },
];

async function main() {
  process.env.LLM_PROVIDER = "mock";
  const archive = firstSlugs.map((slug) => {
    const record = events.find((event) => event.slug === slug);
    assert(record, `Missing initial record ${slug}`);
    return applyTrustModel(record);
  });
  const [plan] = planWatchTargets(archive, []);
  assert(plan, "No revision log was discovered from an initial record");
  assert.equal(plan.document.sourceUrl, history);
  assert.equal(plan.contexts.length, 1);
  const { target, event } = plan.contexts[0];
  const watch = { ...target, backfillAfter: archive[0].date };
  const now = new Date("2026-11-23T00:00:00Z");
  const newsSource = OFFICIAL_SOURCE_DEFINITIONS.find(({ id }) => id === "retraction-watch-math");
  assert(newsSource?.mode === "rss", "Missing Retraction Watch RSS source");
  const [papers, statements, news, detection] = await Promise.all([
    createEventResponseSearch(() => archive, { fetchFn: fetchCoverageFixture, sleepFn: async () => {} }).fetchRecent(),
    createAhmStatementsSource(fetchCoverageFixture).fetchRecent(),
    createRssSource({ ...newsSource, feedUrl: newsSource.url, fetchFn: (input) => fetchCoverageFixture(String(input)) }).fetchRecent(),
    detectWatchChanges([watch], {}, fetchCoverageFixture, now),
  ]);
  const [change] = detection.changes;
  assert.equal(detection.changes.length, 1, detection.trace.join("\n"));
  assert.equal(change.date, "2026-10-07");
  const decision = await judgeWatchChange(change, watch, event, {
    id: "coverage-fixture",
    async complete(prompt) {
      assert.match(prompt, /withdrew three manuscripts and revised fourteen others/);
      return JSON.stringify({
        belongs: true, kind: "correction", title: "OpenAI withdraws three manuscripts and corrects fourteen",
        summary: "The October 7 revision log identifies three withdrawals and fourteen revised manuscripts.",
        summaryZh: "10 月 7 日的修订日志记录了三篇撤回及十四篇修订。",
      });
    },
  });
  assert(decision.status === "decided" && decision.verdict.belongs, "The watch verdict could not be parsed");
  const correction = watchChangeToEvent(change, watch, decision.verdict);

  const discoveredMaterials = [...papers, ...statements, ...news];
  const detectUrls = new Set(discoveredMaterials.map(({ url }) => url).concat(correction.sourceUrl));
  const traced = await traceNewsItems(discoveredMaterials, [...archive, correction], fetchCoverageFixture);
  const existingUrls = new Map(archive.map(({ slug, sourceUrl }) => [slug, sourceUrl]));
  const pipeline = await runPipeline(traced, [], { existingUrls });
  // The replay must exercise discovery and matching, even when an archived
  // editorial override happens to have the exact same generated slug.
  assert(pipeline.accepted.every(({ slug }) => !curatedEventLinks[slug]), "A replay record uses a curated slug");
  const deferred = new Map<string, string>();
  const linked = await linkIncomingEvents(pipeline.accepted, [...archive, correction], {
    materials: pipeline.sourceItems,
    defer: (record, review) => deferred.set(record.sourceUrl, review.reason),
  });
  const linkedByUrl = new Map([correction, ...linked].map((record) => [record.sourceUrl, record]));
  let passed = 0;
  for (const { label, url, eventId, kind, evidence } of expected) {
    const record = linkedByUrl.get(url);
    const tracking = record?.tracking;
    const actual = deferred.has(url) ? "held" : tracking?.relatedTo?.kind ?? tracking?.kind;
    const targetId = tracking?.relatedTo?.eventId ?? tracking?.eventId;
    const source = tracking?.evidence?.citedUrl ?? tracking?.evidence?.sourceUrl;
    const discovered = detectUrls.has(url);
    const matched = actual === kind && (kind === "held" || targetId === eventId) && (!evidence || source === evidence);
    if (discovered && matched) passed += 1;
    const reason = deferred.get(url) ?? pipeline.rejected.find(({ item }) => item.url === url)?.reason;
    console.log(`${discovered && matched ? "PASS" : "FAIL"}  ${label} | ${discovered ? "found" : "not found"} | ${actual ?? "unassigned"}` +
      (reason ? ` | ${reason}` : "") + (!matched && tracking ? ` | ${targetId} | ${source}` : ""));
  }
  console.log(`\n${detectUrls.size}/${expected.length} materials discovered, ${passed}/${expected.length} expected outcomes, ${deferred.size} deferred.`);
  assert.equal(passed, expected.length, "Coverage or attribution differs from the reviewed expectations");
  assert.equal(detectUrls.size, expected.length, "Unexpected source material was collected");

  const tracked = new Map(buildTrackedEvents([...archive, correction, ...linked]).map((line) => [line.id, line]));
  assert.deepEqual(updatesOf(tracked.get(release)!).map(({ kind }) => kind), ["correction", "initial"]);
  assert.equal(tracked.get(release)!.latestAt, correction.date);
  assert.equal(tracked.get(release)!.progress.filter(({ kind }) => kind === "report").length, 1);
  assert.equal(updatesOf(tracked.get(riemann)!).length, 1);
  assert.equal(tracked.get(riemann)!.relations.filter(({ kind }) => kind === "response").length, 1);
  assert.equal(tracked.get(navier)!.startedAt, archive.find((record) => eventIdOf(record) === navier)!.date);

  for (const { slug, sourceUrl } of pipeline.accepted) existingUrls.set(slug, sourceUrl);
  const rerun = await runPipeline(traced, [], {
    existingUrls, existingFingerprints: new Map(pipeline.fingerprints),
  });
  const consumed = detection.nextState[watch.id];
  const watchAgain = await detectWatchChanges([watch], { [watch.id]: { ...consumed, pending: [] } }, fetchCoverageFixture, now);
  assert.equal(watchAgain.changes.length, 0, "The unchanged log queued its correction again");
  assert.equal(rerun.accepted.length, 0, "An unchanged material entered processing again");
  assert.equal(rerun.rejected.length, 0, "An unchanged material was rejected on replay");
  assert.equal(rerun.trace.filter(({ step }) => step === "skip-unchanged").length, 1);
  console.log(`PASS  Replay | ${traced.length} unchanged materials skipped, 0 new timeline nodes or duplicates.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
