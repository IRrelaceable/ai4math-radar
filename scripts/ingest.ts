import { withStorageTransaction } from '@/lib/db/sqlite';
import { loadEnv } from "./env";
import { createDocumentReader,readCachedDocument } from '@/lib/documents/reader';
import { backfillDocumentReadings } from '@/lib/documents/backfill';
import { bindDeclaredRelease } from '@/lib/documents/releases';
import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { runPipeline, mapWithConcurrency, classifyItem } from "@/agents/researchTracker/tracker";
import { getStore } from "@/lib/db";
import {
  appendIngestedEvents,
  readIngestedFingerprints,
  readPendingZh,
  writeIngestedFingerprints,
  writePendingZh,
  writeIngestJson,
  type PendingZhEntry,
} from "@/lib/db/ingested";
import { readPendingRelations, recordMaterialExclusion, stageMaterials, writePendingRelations, type PendingRelation } from "@/lib/db/materials";
import { backoffMs, readSourceStatuses, updateSourceStatus } from "@/lib/db/sourceStatus";
import { inspectIngestHealth, writeIngestHealth } from '@/lib/db/ingestHealth';
import { getLiveResearchSources, type ResearchSource } from "@/lib/sources";
import { createArxivFollowupSource } from "@/lib/sources/arxiv";
import { confirmNewsDelivery } from "@/lib/sources/eventDiscovery";
import { publicResponseSources } from "@/lib/sources/eventResponses";
import { arxivVersionOf } from "@/lib/utils";
import { isNewsArticleUrl, readNewsArticle, traceNewsItems } from "@/lib/sources/newsTrace";
import { writeStaticData } from "@/lib/buildDataset";
import { linkIncomingEvents } from "@/lib/tracking";
import { reconcileReadings } from '@/lib/tracking/reconcile';
import {isConfirmedTrackingUpdate,hasTrackingTargetHint} from '@/lib/tracking/scope';
import { noteEvidenceAttempt, planEvidenceRetries } from '@/lib/tracking/evidenceRetry';
import { needsOriginalSource } from '@/lib/sourceProvenance';
import { chineseGaps, repairChineseFields } from "@/lib/i18n/repair";
import { observeTrackingRelations } from "@/lib/relation-shadow";
import { diffLLMTotals, snapshotLLMTotals } from "@/lib/llm/provider";
import type { RawResearchItem, ResearchEvent } from "@/types";

/**
 * Run the ingest pipeline outside Next.
 *
 * The site is a static export, so there is no API route to click: this script
 * is the sync. It is what the scheduled GitHub Actions job runs, and it is
 * also the local equivalent of the old /sources buttons.
 *
 *   npm run sync                          # every registered live source
 *   npm run sync -- --source=arxiv        # one source (repeatable)
 *   npm run sync -- --source=arxiv --since=2026-09-01 --limit=100
 *   npm run sync -- --news-url=<article-url> --dry
 *   npm run sync -- --dry                 # fetch + classify, persist nothing
 *   npm run sync -- --all --force        # ignore failure backoff, retry all sources
 *   npm run sync:shadow                   # sync all sources and log rule-only comparisons
 *   npm run sync -- --source=arxiv --shadow --dry  # write the observation report only
 *
 * Without `--since`, each source resumes from the cursor stored by its last
 * successful run.
 */
/**
 * Large enough to cover a multi-week source outage in one catch-up run: the
 * arXiv adapter pages 200 records at a time, and a month of the AI4Math query
 * is roughly 850 records. A smaller default would truncate the gap and then
 * advance the cursor past the records it never fetched.
 */
const DEFAULT_LIMIT = 600;

/**
 * Retry the translation of events held by a previous run.
 *
 * Runs before the source loop so restored records join this run's matching
 * context. Each entry keeps its enrichment — only the Chinese text is
 * re-requested — and stays queued (with an attempt counter) until it
 * completes, exactly like the watch module's pending revisions.
 */
interface MaterialEvent {
  event: ResearchEvent;
  material?: RawResearchItem;
  budgetMs?: number;
}

function isSuperseded(entry: MaterialEvent, stored: ResearchEvent | undefined): boolean {
  return Boolean(stored && (stored.updatedAt > entry.event.updatedAt ||
    (stored.updatedAt === entry.event.updatedAt && chineseGaps(stored).missing.length === 0)));
}

async function translateEntries(entries: MaterialEvent[], previous: Map<string, PendingZhEntry>) {
  const ready: MaterialEvent[] = [];
  const held: PendingZhEntry[] = [];
  const now = new Date().toISOString();
  await mapWithConcurrency(entries, 2, async (entry) => {
    const { budgetMs, ...saved } = entry;
    const result = await repairChineseFields(entry.event, undefined, budgetMs);
    if (result.missing.length === 0) {
      ready.push({ ...saved, event: result.event });
      return;
    }
    const last = previous.get(entry.event.slug);
    const attempts = (last?.attempts ?? 0) + 1;
    held.push({ ...saved, event: result.event, missing: result.missing, attempts,
      firstHeldAt: last?.firstHeldAt ?? now, lastTriedAt: now });
    if (attempts % 5 === 0) {
      console.warn(`[zh] ${entry.event.slug} still incomplete after ${attempts} runs (${result.missing.join(", ")})`);
    }
  });
  return { ready, held };
}

interface Options {
  all: boolean;
  sources: string[];
  newsUrls: string[];
  since?: string;
  limit: number;
  dry: boolean;
  force: boolean;
  shadow: boolean;
  pendingOnly:boolean;
  trackingOnly:boolean;
}

function parseArgs(argv: string[]): Options {
  const options: Options = { all: false, sources: [], newsUrls: [], limit: DEFAULT_LIMIT, dry: false, force: false, shadow: false, pendingOnly:false,trackingOnly:false };
  for (const arg of argv) {
    if (arg === "--all") options.all = true;
    else if (arg === "--dry") options.dry = true;
    else if (arg === "--force") options.force = true;
    else if (arg === "--shadow") options.shadow = true;
    else if (arg === "--pending-only") options.pendingOnly = true;
    else if (arg === "--tracking-only") options.trackingOnly = true;
    else if (arg.startsWith("--source=")) options.sources.push(arg.slice("--source=".length));
    else if (arg.startsWith("--news-url=")) {
      const url = arg.slice("--news-url=".length);
      if (!isNewsArticleUrl(url)) throw new Error(`Unsupported news article: ${url}`);
      if (!options.newsUrls.includes(url)) options.newsUrls.push(url);
    }
    else if (arg.startsWith("--since=")) options.since = arg.slice("--since=".length);
    else if (arg.startsWith("--limit=")) {
      const value = Number.parseInt(arg.slice("--limit=".length), 10);
      if (Number.isFinite(value) && value > 0) options.limit = value;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  if (options.since && !/^\d{4}-\d{2}-\d{2}$/.test(options.since)) {
    throw new Error("--since must be YYYY-MM-DD");
  }
  return options;
}

async function main() {
  loadEnv();
  const options = parseArgs(process.argv.slice(2));
  let existingRecords = await getStore().listEvents();
  const published = new Map(existingRecords.map((event) => [event.slug, event]));
  const readDocument = createDocumentReader();
  const documents = {checked:0, read:0, unavailable:0};
  const readMaterial = async (item: RawResearchItem) => {
    const result = bindDeclaredRelease(await readDocument(item), published.values());
    if (result.reading) {
      documents.checked += 1;
      documents[result.reading.status] += 1;
      if (documents.checked % 10 === 0) console.log(`[documents] ${JSON.stringify(documents)}`);
    }
    return result;
  };
  if (options.all && !options.dry && !options.pendingOnly) {
    const reading = await backfillDocumentReadings(existingRecords, { limit: 5, read: readMaterial });
    console.log(`[documents] ${JSON.stringify(reading)}`);
    const reconciliation=await reconcileReadings(await getStore().listEvents());
    if(reconciliation.changes.length)appendIngestedEvents(reconciliation.changes);
    writeIngestJson(path.join('data/ingested/discovery','tracking-reconciliation.json'),{checkedAt:new Date().toISOString(),checked:reconciliation.checked,
      changed:reconciliation.changes.map(e=>e.slug),held:reconciliation.held});
    console.log(`[tracking] ${reconciliation.checked} cached readings checked, ${reconciliation.changes.length} updated, ${reconciliation.held.length} held for review`);
    existingRecords=await getStore().listEvents();
    published.clear();for(const event of existingRecords)published.set(event.slug,event);
  }
  const registry = getLiveResearchSources(() => published.values());
  const revisions = createArxivFollowupSource(() => published.values());
  registry[revisions.id] = revisions;
  const responseSearch = registry['event-response-search'];
  for (const source of publicResponseSources) registry[source.id] = source;
  const runTokens = snapshotLLMTotals();

  const selected: ResearchSource[] = options.all
    ? Object.values(registry)
    : options.sources.map((id) => {
        const source = registry[id];
        if (!source) {
          throw new Error(
            `unknown source "${id}"; available: ${Object.keys(registry).join(", ")}`
          );
        }
        return source;
      });

  if (options.newsUrls.length) {
    selected.push({
      id: "news-article",
      label: "Submitted news articles",
      defaultEventType: "Research",
      fetchRecent: () => Promise.all(options.newsUrls.map((url) => readNewsArticle(url))),
    });
  }

  if (selected.length === 0) {
    console.log(`Usage: npm run sync -- [--all | --source=<id> ... | --news-url=<url> ...] [--since=YYYY-MM-DD] [--limit=N] [--dry] [--force] [--shadow]`);
    console.log(`Available sources: ${Object.keys(registry).join(", ")}`);
    return;
  }

  const shadowPath = options.shadow
    ? path.join(".cache", "relation-shadow", `${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}.jsonl`)
    : undefined;
  function logShadow(entry: object) {
    if (!shadowPath) return;
    try {
      fs.mkdirSync(path.dirname(shadowPath), { recursive: true });
      fs.appendFileSync(shadowPath, JSON.stringify(entry) + "\n", "utf8");
    } catch (error) {
      console.warn(`[shadow] report write failed: ${String(error)}`);
    }
  }
  if (shadowPath) console.log(`[shadow] rule-only report: ${path.resolve(shadowPath)}`);
  logShadow({ type: "run", date: new Date().toISOString(), mode: "rules-only", dry: options.dry, sources: selected.map((source) => source.id) });

  const statuses = readSourceStatuses();
  // Seed/stored events already own their slugs; a record that shares a headline
  // gets a hashed suffix instead of replacing the existing event.
  const reviewedReports = new Set(existingRecords.filter((event) =>
    event.provenance === "curated" && event.sourceTier === "S3" && event.originalSource
  ).map((event) => event.sourceUrl));
  const reviewedResponses = new Set(existingRecords.filter((event) => event.provenance === "curated").map((event) => event.sourceUrl));
  const pendingZh = new Map(readPendingZh().map((entry) => [entry.event.slug, entry]));
  const pendingRelations = new Map(readPendingRelations().map((entry) => [entry.event.slug, entry]));
  const existingUrls = new Map(existingRecords.map((event) => [event.slug, event.sourceUrl]));
  for (const { event } of [...pendingZh.values(), ...pendingRelations.values()]) {
    if (!existingUrls.has(event.slug)) existingUrls.set(event.slug, event.sourceUrl);
  }

  const saveRelations = () => writePendingRelations([...pendingRelations.values()]);
  let added = 0;
  let updated = 0;
  let failed = 0;
  let skipped = 0;
  function reviewFingerprint(event: ResearchEvent, material?: RawResearchItem): string {
    return createHash("sha256").update(JSON.stringify({
      event: [event.sourceUrl, event.title, event.summary], material,
      archive: [...published.values()].map((record) => [
        record.slug, record.sourceUrl, record.githubUrl, record.updatedAt,
        record.sources?.filter((source) => source.role), record.tracking?.eventId,
      ]),
    })).digest("hex");
  }
  function scanChineseHistory() {
    const now = new Date().toISOString();
    let added = 0;
    for (const record of published.values()) {
      const gap = chineseGaps(record);
      if (!gap.missing.length || pendingZh.has(record.slug)) continue;
      pendingZh.set(record.slug, {
        event: gap.event, missing: gap.missing, attempts: 0, firstHeldAt: now, lastTriedAt: now,
      });
      added += 1;
    }
    if (added) {
      writePendingZh([...pendingZh.values()]);
      console.log(`[zh] historical scan queued ${added} incomplete record(s)`);
    }
  }
  const trackingDeferred=new Map<string,string>();
  const materialIdentity=(item:RawResearchItem)=>`${item.sourceId??''}\n${item.id}\n${item.url??''}`;
  const deferIndependent=(event:ResearchEvent,material?:RawResearchItem,reason='Tracking-only scope: independent historical research retained for general collection, without a confirmed continuation of an archived event')=>{
    if(material)trackingDeferred.set(materialIdentity(material),reason);
    logShadow({type:'tracking-only-independent',slug:event.slug,materialId:material?.id,reason});
  };
  async function beforeReadForTracking(event:ResearchEvent,material:RawResearchItem):Promise<boolean>{
    if(!options.trackingOnly||material.responseEvidence||material.publicationUpdate||material.researchArea||
      readCachedDocument(material)||hasTrackingTargetHint(event,published.values()))return true;
    deferIndependent(event,material,'Tracking-only scope: metadata has no specific archived-event anchor and no cached body evidence; retained for later review');
    return false;
  }
  async function beforeEnrich(event: ResearchEvent, material: RawResearchItem): Promise<boolean> {
    if (options.dry&&!options.trackingOnly) return true;
    if (needsOriginalSource(material)) {
      if(options.dry)return false;
      pendingRelations.set(event.slug, { event, material, enrichmentPending: true,
        review: { reason: 'A discovered news lead needs a readable report and a verified original artifact', candidates: [] },
        reviewFingerprint: reviewFingerprint(event, material) }); saveRelations(); return false;
    }
    let unresolved = false;
    const linked=await linkIncomingEvents([event], [...published.values()], {
      materials: new Map([[event.slug, material]]),
      defer(record, review) {
        unresolved = true;
        if(options.dry)return;
        pendingRelations.set(record.slug, { event: record, material, review, enrichmentPending: true,
          reviewFingerprint: reviewFingerprint(event, material) });
        saveRelations();
      },
    });
    if(!unresolved&&options.trackingOnly&&(!linked[0]||!isConfirmedTrackingUpdate(linked[0],published.values()))){
      deferIndependent(event,material);return false;
    }
    return !unresolved;
  }
  async function publishEntries(ready: MaterialEvent[], held: PendingZhEntry[], complete?: () => void) {
    const bySlug = new Map(ready.map((entry) => [entry.event.slug, entry]));
    const materials = new Map(ready.flatMap(({ event, material }) => material ? [[event.slug, material] as const] : []));
    for (const entry of held) pendingZh.set(entry.event.slug, entry);
    if (held.length) writePendingZh([...pendingZh.values()]);

    const deferred: PendingRelation[] = [];
    const candidates = await linkIncomingEvents(ready.map(({ event }) => ({ ...event, tracking: undefined })),
      [...published.values()], {
        materials,
        unpublished: [...pendingZh.values(), ...pendingRelations.values()]
          .map(({ event }) => event).filter((event) => !bySlug.has(event.slug)),
        defer(event, review) { deferred.push({ ...bySlug.get(event.slug), event, review }); },
      });
    const scopeDeferred=options.trackingOnly?candidates.filter(event=>!isConfirmedTrackingUpdate(event,published.values())):[];
    for(const event of scopeDeferred)deferIndependent(event,materials.get(event.slug));
    const scopeSlugs=new Set(scopeDeferred.map(event=>event.slug));
    const linked=candidates.filter(event=>!scopeSlugs.has(event.slug));
    for (const entry of deferred) pendingRelations.set(entry.event.slug, {
      ...entry, reviewFingerprint: reviewFingerprint(entry.event, entry.material),
    });
    if (deferred.length) saveRelations();
    const nextZh = new Map(pendingZh), nextRelations = new Map(pendingRelations);
    const removedZh = ready.map(({ event }) => nextZh.delete(event.slug)).some(Boolean);
    const removedRelations = [...linked, ...scopeDeferred, ...held.map(({ event }) => event)]
      .map(event => nextRelations.delete(event.slug)).some(Boolean);
    const result = withStorageTransaction(() => {
      const stored = linked.length ? appendIngestedEvents(linked) : undefined;
      if (removedZh) writePendingZh([...nextZh.values()]);
      if (removedRelations) writePendingRelations([...nextRelations.values()]);
      complete?.();
      return stored;
    });
    pendingZh.clear(); for (const entry of nextZh) pendingZh.set(...entry);
    pendingRelations.clear(); for (const entry of nextRelations) pendingRelations.set(...entry);
    for (const event of linked) published.set(event.slug, event);
    for (const { event } of [...ready, ...held]) existingUrls.set(event.slug, event.sourceUrl);
    return { result, linked, deferred };
  }

  if (!options.dry) {
    const oldZh = [...pendingZh.values()].filter((entry) => isSuperseded(entry, published.get(entry.event.slug)));
    const oldRelations = [...pendingRelations.values()].filter((entry) =>
      isSuperseded(entry, published.get(entry.event.slug)) ||
      (pendingZh.get(entry.event.slug)?.event.updatedAt ?? "") >= entry.event.updatedAt
    );
    for (const { event } of oldZh) pendingZh.delete(event.slug);
    for (const { event } of oldRelations) pendingRelations.delete(event.slug);
    if (oldZh.length) writePendingZh([...pendingZh.values()]);
    if (oldRelations.length) saveRelations();
    scanChineseHistory();
    for (const entry of [...pendingRelations.values()]) {
      if (entry.material?.sourceId !== "event-response-search" || entry.material.responseEvidence) continue;
      const classification = classifyItem(entry.material);
      if (classification.isAI4Math) continue;
      const reason = classification.reasons.join(", ");
      recordMaterialExclusion(entry.material, reason);
      pendingRelations.delete(entry.event.slug);
      saveRelations();
      console.log(`[tracking] excluded ${entry.event.slug}: ${reason}`);
    }
    const retryNews = planEvidenceRetries([...pendingRelations.values()], 5, new Date(), options.force);
    if (retryNews.length) {
      const traced = await traceNewsItems(retryNews.map(({ material }) => material!), published.values());
      for (const entry of retryNews) {
        const improved = traced.find((item) => item.url === entry.material?.url && (item.originalSource || item.sourceTier !== 'S3'));
        noteEvidenceAttempt(entry, Boolean(improved));
        if (improved) { entry.material = improved; entry.reviewFingerprint = undefined; }
      }
      saveRelations();
    }
    const needsReview = (entry: PendingRelation) => options.force ||
      (!(entry.material && needsOriginalSource(entry.material) &&
        entry.evidenceRetry && Date.parse(entry.evidenceRetry.nextAttemptAt) > Date.now()) &&
      entry.reviewFingerprint !== reviewFingerprint(entry.event, entry.material));
    const unprocessed = [...pendingRelations.values()].filter((entry) => entry.enrichmentPending && entry.material && needsReview(entry));
    const recovered = unprocessed.length ? await runPipeline(unprocessed.map((entry) => entry.material!), [], {
      existingUrls, beforeEnrich, readMaterial,beforeRead:beforeReadForTracking,
    }) : undefined;
    const recoveredEntries = recovered?.accepted.map((event) => ({
      event, material: recovered.sourceItems.get(event.slug), budgetMs: recovered.remainingBudgets.get(event.slug),
    })) ?? [];
    const { ready, held } = await translateEntries([...pendingZh.values(), ...recoveredEntries], pendingZh);
    const alreadyReady = [...pendingRelations.values()].filter((entry) =>
      !entry.enrichmentPending && !pendingZh.has(entry.event.slug) && needsReview(entry));
    if (ready.length || held.length || alreadyReady.length) {
      const retry = await publishEntries([...ready, ...alreadyReady], held);
      added += retry.result?.added ?? 0;
      updated += retry.result?.updated ?? 0;
      console.log(`[recovery] stored +${retry.result?.added ?? 0} ~${retry.result?.updated ?? 0}, held ${held.length} for Chinese, ${retry.deferred.length} for relations`);
      logShadow({ type: "retry", published: retry.linked.length, heldZh: held.length, heldRelations: retry.deferred.length });
    }
  }

  // A manually selected source, a dry run and --force are explicit retries;
  // only the scheduled full sweep honours the cooldown.
  const applyBackoff = options.all && !options.dry && !options.force;

  for (const [index, source] of selected.entries()) {
    const previous = statuses[source.id];
    // Publishers can deposit historical notices long after their publication date.
    const since = options.since ?? (source.id === "crossref" ? undefined : previous?.cursor);
    const startedAt = new Date().toISOString();
    let coolingDown = false;
    let fetchIssue: string | undefined;
    let fetchAttempted = false;
    if(options.pendingOnly){
      coolingDown=true;
      fetchIssue=previous?.fetchStatus==='error'?previous.lastFetchError??previous.lastError??'The previous remote fetch failed; this pass only processes saved material':undefined;
    }

    // News discovery keeps its own per-feed backoff and can deliver pooled
    // material while publishers are down, so a source-level cooldown would
    // only block local work that no longer depends on the remote fetch.
    if (!options.pendingOnly && applyBackoff && source.id !== "news-article" && source.id !== "event-news-search") {
      const failures =
        previous?.consecutiveFailures ?? (previous?.status === "error" ? 1 : 0);
      const waitMs = backoffMs(failures);
      const lastFetchAttempt = previous?.lastFetchAttemptAt ?? previous?.lastAttemptAt;
      const lastAttempt = lastFetchAttempt
        ? Date.parse(lastFetchAttempt)
        : Number.NaN;
      const elapsedMs = Number.isFinite(lastAttempt)
        ? Date.now() - lastAttempt
        : Number.POSITIVE_INFINITY;
      if (waitMs > 0 && elapsedMs < waitMs) {
        skipped += 1;
        logShadow({ type: "source", source: source.id, status: "cooldown", since });
        console.log(
          `[${index + 1}/${selected.length}] ${source.id} remote fetch skipped: ${failures} consecutive ` +
            `failure(s), retry in ${Math.ceil((waitMs - elapsedMs) / 60_000)} min (--force overrides)`
        );
        coolingDown = true;
        fetchIssue = previous?.lastFetchError ?? previous?.lastError ?? 'Remote source is cooling down';
      }
    }

    console.log(
      `[${index + 1}/${selected.length}] ${source.id}${since ? ` since ${since}` : ""}`
    );

    let observations: Awaited<ReturnType<typeof observeTrackingRelations>> | undefined;
    let heldForLog: { slug: string; fields: string[] }[] | undefined;
    const sourceTokens = snapshotLLMTotals();
    const sourceStarted = performance.now();
    try {
      let fetched: RawResearchItem[] = [];
      if (!coolingDown) {
        fetchAttempted = true;
        try {
          fetched = await source.fetchRecent({ limit: options.limit, since });
          fetchIssue = source.lastFetchIssue;
        } catch (error) {
          fetchIssue = String(error);
        }
      }
      // A source can fail its remote fetch yet still return stored material.
      // Keep processing that material, but never report a clean sync.
      if (fetchIssue) console.warn(`  ${source.id} fetch issue: ${fetchIssue}`);
      const traced = (await traceNewsItems(fetched, published.values())).map((item) => ({
        ...item, sourceId: item.sourceId ?? source.id,
      }));
      console.log(`[stage] ${JSON.stringify({ source: source.id, phase: "fetch-and-trace", durationMs: Math.round(performance.now() - sourceStarted) })}`);
      const staged = options.dry ? undefined : stageMaterials(source.id, traced, options.force,{limit:options.limit});
      // Only a durable snapshot confirms that a news lead was handed downstream.
      // Until this point it stays eligible, so --dry and interrupted saves do
      // not silently drop the item from later syncs.
      if (staged && source.id === "event-news-search") confirmNewsDelivery(traced);
      if (staged) source.confirmStaged?.(fetched);
      const alreadyPublished = source.id === responseSearch.id ? new Set([...published.values()].map(({ sourceUrl }) => sourceUrl)) : undefined;
      const knownPaperIds = alreadyPublished ? new Set([...published.values()].flatMap((event) => [event.sourceUrl, event.paperUrl]
        .flatMap((url) => arxivVersionOf(url)?.id ?? []))) : undefined;
      const items = staged ? staged.items.filter((item) => !item.url || (
        !reviewedReports.has(item.url) && !alreadyPublished?.has(item.url) &&
        !knownPaperIds?.has(arxivVersionOf(item.url)?.id ?? "") &&
        (!(item.responseEvidence || item.publicationUpdate) || !reviewedResponses.has(item.url))
      )) : traced;
      const enrichStarted = performance.now();
      const result = await runPipeline(items, [source], {
        beforeRead:beforeReadForTracking,
        readMaterial,
        beforeEnrich,
        existingFingerprints: options.dry && !options.shadow ? undefined : readIngestedFingerprints(),
        existingUrls,
        papers: new Map([...published.values(), ...[...pendingZh.values()].map(({ event }) => event)]
          .flatMap((event) => {
            const arxiv = arxivVersionOf(event.paperUrl) ?? arxivVersionOf(event.sourceUrl);
            return [...(event.paperUrl ? [[event.paperUrl, event] as const] : []),
              ...(arxiv ? [[`https://arxiv.org/abs/${arxiv.id}`, event] as const] : [])];
          })),
      });
      console.log(`[stage] ${JSON.stringify({ source: source.id, phase: "classify-match-enrich",
        durationMs: Math.round(performance.now() - enrichStarted), processingFailed: result.processingFailed.length })}`);
      const publicationStarted = performance.now();
      const before = [...published.values()];
      let eventLinked: ResearchEvent[];
      let persisted: ReturnType<typeof appendIngestedEvents> | undefined;
      if (options.dry) {
        eventLinked = await linkIncomingEvents(result.accepted, before, { materials: result.sourceItems,
          defer(event, review) {
            if (source.id === "news-article") console.log(`  held ${event.slug}: ${review.reason}`);
            logShadow({ type: "pending-relations", source: source.id, slug: event.slug, ...review });
          },
        });
        if(options.trackingOnly)eventLinked=eventLinked.filter(event=>isConfirmedTrackingUpdate(event,before));
      } else {
        const entries = result.accepted.map((event) => ({
          event, material: result.sourceItems.get(event.slug), budgetMs: result.remainingBudgets.get(event.slug),
        }));
        const { ready, held } = await translateEntries(entries, pendingZh);
        const publication = await publishEntries(ready, held, () => {
          if (result.fingerprints.length) writeIngestedFingerprints(result.fingerprints);
          staged?.finish(result.processingFailed,staged.items.flatMap(item=>{
            const reason=trackingDeferred.get(materialIdentity(item));return reason?[{item,reason}]:[];
          }));
        });
        eventLinked = publication.linked;
        persisted = publication.result;
        heldForLog = held.map(({ event, missing }) => ({ slug: event.slug, fields: missing }));
        if (publication.deferred.length) {
          logShadow({ type: "pending-relations", source: source.id, entries: publication.deferred.map(({ event, review }) => ({ slug: event.slug, ...review })) });
          console.log(`  held ${publication.deferred.length} record(s) for more relationship evidence`);
        }

        if (result.processingFailed.length) {
          console.warn(`  retained ${result.processingFailed.length} material(s) for model retry`);
        }
      }
      console.log(`[stage] ${JSON.stringify({ source: source.id, phase: "translate-and-publish",
        durationMs: Math.round(performance.now() - publicationStarted) })}`);
      if (source.id === "news-article") {
        for (const item of traced.filter((item) => item.sourceTier === "S3")) {
          console.log(`  report: ${item.url}`);
          console.log(`  original: ${item.originalSource?.url ?? "unresolved"}`);
          const event = eventLinked.find((event) => event.sourceUrl === item.url);
          if (event) console.log(`  assignment: ${event.tracking?.kind} ${event.tracking?.matchedToSlug ?? event.slug}`);
        }
      }
      if (source.id === revisions.id) {
        const updates = eventLinked.filter(({ tracking }) => tracking?.kind === "followup" || tracking?.kind === "retraction").length;
        console.log(`  ${fetched.length} later arXiv versions found, ${updates} linked as progress`);
      }
      if (options.shadow && result.accepted.length > 0) {
        try {
          observations = await observeTrackingRelations(result.accepted, eventLinked, before, result.sourceItems);
        } catch (error) {
          logShadow({ type: "observation-error", source: source.id });
          console.warn(`[shadow] evaluation failed for ${source.id}: ${String(error)}`);
        }
      }

      const latestDate = fetched.length >= options.limit ? undefined :
        [...fetched.map((item) => item.publishedAt), previous?.cursor].filter(Boolean).sort().at(-1);
      if (!options.dry && fetched.length >= options.limit) {
        console.warn(`  ${source.id} hit the fetch limit; the collection cursor was retained`);
      }
      if (!options.dry) {
        const counts = inspectIngestHealth().sources[source.id] ?? { pendingMaterials: 0, pendingTranslations: 0, pendingRelations: 0 };
        const processingPending = Object.values(counts).some(Boolean);
        updateSourceStatus(source.id, {
          label: source.label,
          status: fetchIssue || processingPending ? "error" : "success",
          fetchStatus: options.pendingOnly ? previous?.fetchStatus??'cooldown' : coolingDown ? 'cooldown' : fetchIssue ? 'error' : 'success',
          processingStatus: processingPending ? 'pending' : 'complete',
          ...counts,
          lastAttemptAt: startedAt,
          ...(fetchAttempted ? { lastFetchAttemptAt: startedAt } : {}),
          ...(fetchIssue ? { lastFetchError: fetchIssue } : {}),
          ...(fetchAttempted&&!fetchIssue ? { lastFetchSuccessAt: new Date().toISOString() } : {}),
          ...(fetchIssue
            ? { lastError: fetchIssue }
            : processingPending ? { lastError: 'Fetch succeeded; downstream processing is still pending' }
              : { lastSuccessAt: new Date().toISOString() }),
          accepted: result.accepted.length,
          added: persisted?.added ?? 0,
          updated: persisted?.updated ?? 0,
          rejected: result.rejected.length,
          total: persisted?.total,
          ...(!fetchIssue && latestDate ? { cursor: latestDate } : {}),
        });
      }

      if (fetchIssue && !coolingDown) failed += 1;
      added += persisted?.added ?? 0;
      updated += persisted?.updated ?? 0;
      logShadow({ type: "source", source: source.id, status: options.dry ? "dry" : fetchIssue || result.processingFailed.length || heldForLog?.length ? "partial-error" : "success",
        since, fetched: fetched.length, accepted: result.accepted.length, rejected: result.rejected.length,
        added: persisted?.added ?? 0, updated: persisted?.updated ?? 0,
        heldForTranslation: heldForLog ?? [], observations });
      const sourceUsage = diffLLMTotals(sourceTokens);
      if (sourceUsage.calls > 0) {
        logShadow({ type: "usage", source: source.id, ...sourceUsage });
        console.log(
          `  tokens: in=${sourceUsage.inputTokens} out=${sourceUsage.outputTokens} ` +
            `calls=${sourceUsage.calls} failedCalls=${sourceUsage.failedCalls}` +
            (sourceUsage.reportedCalls < sourceUsage.calls
              ? ` (${sourceUsage.calls - sourceUsage.reportedCalls} call(s) reported no usage)`
              : "")
        );
      }
      console.log(
        `  fetched ${fetched.length}, accepted ${result.accepted.length}, rejected ${result.rejected.length}` +
          (persisted
            ? `, stored +${persisted.added} ~${persisted.updated}`
            : options.dry
              ? " (dry run)"
              : " (nothing stored)") +
          (heldForLog?.length ? `, held ${heldForLog.length} for Chinese` : "")
      );
    } catch (error) {
      failed += 1;
      logShadow({ type: "source", source: source.id, status: "error", since,
        ...((heldForLog?.length ?? 0) > 0 && { heldForTranslation: heldForLog }), observations });
      console.error(`  failed: ${String(error)}`);
      if (!options.dry) {
        updateSourceStatus(source.id, {
          label: source.label,
          status: "error",
          fetchStatus: coolingDown ? 'cooldown' : fetchIssue ? 'error' : 'success',
          processingStatus: 'error',
          ...(fetchIssue ? { lastFetchError: fetchIssue } : {}),
          ...(fetchAttempted ? { lastFetchAttemptAt: startedAt } : {}),
          lastAttemptAt: startedAt,
          lastError: String(error),
        });
      }
    }
  }

  // Later sources may have supplied the missing target of an earlier record.
  if (!options.dry && added + updated > 0 && pendingRelations.size) {
    const retry = await publishEntries([...pendingRelations.values()].filter((entry) => !entry.enrichmentPending), []);
    added += retry.result?.added ?? 0;
    updated += retry.result?.updated ?? 0;
    logShadow({ type: "relation-retry", published: retry.linked.length, held: retry.deferred.length });
  }
  const runUsage = diffLLMTotals(runTokens);
  console.log(
    `\nDone: +${added} new, ~${updated} updated, ${failed} source(s) failed, ${skipped} cooled down.`
  );
  if (runUsage.calls > 0) {
    console.log(
      `[tokens] run total: in=${runUsage.inputTokens} out=${runUsage.outputTokens} ` +
        `calls=${runUsage.calls}` +
        (runUsage.reportedCalls < runUsage.calls
          ? ` (${runUsage.calls - runUsage.reportedCalls} call(s) reported no usage)`
          : "")
    );
  }
  logShadow({ type: "summary", added, updated, failed, skipped, usage: runUsage });

  if (!options.dry) {
    scanChineseHistory();
    const health = inspectIngestHealth();
    for (const entry of Object.values(readSourceStatuses())) {
      const counts = health.sources[entry.id] ?? { pendingMaterials: 0, pendingTranslations: 0, pendingRelations: 0 };
      const pending = Object.values(counts).some(Boolean);
      const recovered = entry.processingStatus === 'pending' && !pending && entry.fetchStatus === 'success';
      updateSourceStatus(entry.id, { ...counts,
        ...(pending ? { status: 'error', processingStatus: 'pending' }
          : recovered ? { status: 'success', processingStatus: 'complete', lastSuccessAt: new Date().toISOString() }
          : entry.processingStatus === 'pending' ? { processingStatus: 'complete' }
          : {}),
      });
    }
    writeIngestHealth(readSourceStatuses());
    const rows = await writeStaticData();
    for (const row of rows) {
      console.log(`[data] ${row.lang}: ${row.events} events, ${row.kb} KB`);
    }
  }

  // A partial failure still updates the site; a total failure should be red in CI.
  // Cooled-down sources are known-bad, so they count on the failed side.
  if (failed > 0 && failed + skipped === selected.length) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
