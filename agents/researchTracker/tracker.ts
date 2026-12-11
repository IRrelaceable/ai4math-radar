import type { EventEntities, EventType, RawResearchItem, ResearchEvent, SourceType } from "@/types";
import { slugify } from "@/lib/utils";
import { applyTrustModel } from "@/lib/verification";
import { researchSources, type ResearchSource } from "@/lib/sources";
import { classifyItem, type Classification } from "./classifier";
import { scopeExclusion } from '@/lib/curation/exclusions';
import { canonicalRecordUrl } from '@/lib/recordIdentity';
import { summarize } from "./summarizer";
import { extractEcosystemMetadata, type ExtractedMetadata } from "./metadata";
import { extractContribution, type ExtractedContribution } from "./contribution";
import { extractNamedEntities } from "./entities";
import { classifyDirection } from "./direction";
import { enrichResearchItem } from "./enrich";
import { fingerprintItem } from "@/lib/db/ingested";
import { remainingLLMTime, withLLMBudget } from "@/lib/llm/runtime";
import { compactReading } from '@/lib/documents/reader';

export interface PipelineStepResult {
  step: string;
  detail: string;
}

export interface PipelineResult {
  remainingBudgets: Map<string, number>;
  processingFailed: { item: RawResearchItem; error: string }[];
  accepted: ResearchEvent[];
  rejected: { item: RawResearchItem; reason: string }[];
  trace: PipelineStepResult[];
  /** slug -> source fingerprint for accepted items (caller may persist these). */
  fingerprints: [string, string][];
  /** Original material for each accepted record, before model rewriting. */
  sourceItems: Map<string, RawResearchItem>;
  /** Newest date observed in the raw fetch, including skipped unchanged items. */
  latestSeenDate?: string;
}

/** A classified item that survived dedupe and is waiting for summary text. */
interface PendingItem {
  original: RawResearchItem;
  normalized: RawResearchItem;
  effective: Classification;
  slug: string;
  fingerprint: string;
}

/**
 * researchTracker pipeline (第一版 mock 版本):
 *
 *   Source -> RawResearchItem -> Normalizer -> Classifier -> ResearchEvent
 *
 * Future work (V2/V3) only has to add real ResearchSource implementations and,
 * optionally, an LLM-backed classifier/summarizer behind the same functions.
 */
export async function runPipeline(
  items?: RawResearchItem[],
  sources: ResearchSource[] = researchSources,
  options: {
    limit?: number;
    since?: string;
    /**
     * slug -> source fingerprint for events already persisted. When a slug is
     * present and its source fingerprint is unchanged, summarization (the
     * per-item LLM call) is skipped and the stored event is reused verbatim.
     */
    existingFingerprints?: Map<string, string>;
    /**
     * slug -> source URL for everything already stored. Used to keep two
     * different records that share a headline from collapsing into one slug.
     */
    existingUrls?: Map<string, string>;
    /** An already archived paper supplies its taxonomy for revisions. */
    papers?: ReadonlyMap<string, ResearchEvent>;
    beforeEnrich?: (event: ResearchEvent, material: RawResearchItem) => Promise<boolean>;
    beforeRead?: (event: ResearchEvent, material: RawResearchItem) => Promise<boolean>;
    /** Production supplies one cached reader for every paper source, after initial screening. */
    readMaterial?: (material: RawResearchItem) => Promise<RawResearchItem>;
  } = {}
): Promise<PipelineResult> {
  const { limit, since, existingFingerprints, existingUrls } = options;
  const raw: RawResearchItem[] =
    items ??
      (
        await Promise.all(
          sources.map((s) =>
            s.fetchRecent({ limit, since })
          )
        )
      ).flat();

  const trace: PipelineStepResult[] = [
    {
      step: "ingest",
      detail:
        `received ${raw.length} raw research items` +
        (since ? ` since ${since}` : ""),
    },
  ];
  const accepted: ResearchEvent[] = [];
  const processingFailed: PipelineResult["processingFailed"] = [];
  const remainingBudgets = new Map<string, number>();
  const rejected: { item: RawResearchItem; reason: string }[] = [];
  const fingerprints: [string, string][] = [];
  const sourceItems = new Map<string, RawResearchItem>();
  const latestSeenDate = raw
    .map((item) => item.publishedAt)
    .filter((date): date is string => Boolean(date))
    .sort()
    .pop();
  let skippedUnchanged = 0;
  const pending: PendingItem[] = [];
  const takenSlugs = new Map(existingUrls ?? []);
  const slugByUrl = new Map([...takenSlugs].filter(([, url]) => Boolean(url)).map(([slug, url]) => [canonicalRecordUrl(url), slug]));

  for (const item of raw) {
    let normalized = normalize(item);
    const excluded = scopeExclusion(normalized);
    if (excluded) {
      rejected.push({ item, reason: `Reviewed scope exclusion: ${excluded.reason}` });
      continue;
    }
    const classification = classifyItem(normalized);

    const paperUrl = paperUrlFor(normalized);
    const priorPaper = paperUrl && paperUrl !== normalized.url ? options.papers?.get(paperUrl) : undefined;
    const effective: Classification = priorPaper?.researchArea
        ? { isAI4Math: true, researchArea: priorPaper.researchArea, subArea: priorPaper.subArea,
            reasons: ["revision of an archived paper"] }
      : classification.isAI4Math && classification.researchArea
        ? classification
        // Full-text evidence already cited a known release repository. That
        // citation is more decisive than the generic keyword gate, which can
        // reject a short combinatorics abstract with no "proof"/"theorem".
        : normalized.sourceId === "event-response-search" && normalized.researchArea
          ? {
              isAI4Math: true,
              researchArea: normalized.researchArea,
              subArea: "release-cited follow-up",
              reasons: ["release-cited follow-up evidence"],
            }
        : normalized.eventType && normalized.allowNonAI4Math
          ? {
              isAI4Math: true,
              researchArea: normalized.researchArea,
              subArea: normalized.sourceId,
              reasons: [
                `source-level ecosystem classification: ${normalized.eventType}` +
                  (normalized.sourceId ? ` (${normalized.sourceId})` : ""),
              ],
            }
          : classification;

    // Research items must land in a direction; ecosystem items record an event
    // class instead and are allowed to carry none.
    if (!effective.isAI4Math || (!effective.researchArea && !normalized.eventType)) {
      rejected.push({ item, reason: classification.reasons.join("; ") || "not AI4Math" });
      continue;
    }

    const slug = (normalized.url && slugByUrl.get(canonicalRecordUrl(normalized.url))) || eventSlug(normalized, takenSlugs);
    if (normalized.url) slugByUrl.set(canonicalRecordUrl(normalized.url), slug);
    let fingerprint = fingerprintItem(normalized);
    const previousFingerprint = existingFingerprints?.get(slug);

    // Already stored with identical source text: reuse the stored event and
    // skip the LLM call entirely. This keeps a re-sync cheap (no repeated
    // API spend) instead of re-summarizing every duplicate on every run.
    if (existingFingerprints && previousFingerprint === fingerprint) {
      skippedUnchanged += 1;
      continue;
    }

    const queued = pending.findIndex(entry => entry.slug === slug);
    if (queued >= 0) {
      pending[queued] = { original: item, normalized, effective, slug, fingerprint };
      skippedUnchanged += 1;
    } else pending.push({ original: item, normalized, effective, slug, fingerprint });
  }
  const prepared = await mapWithConcurrency(pending, 2, async (entry) => {
    if(options.beforeRead){
      const provisional=toEvent(entry.normalized,entry.effective,{summary:entry.normalized.abstract??'',significance:''},entry.normalized.eventType,entry.slug);
      if(!await options.beforeRead(provisional,entry.normalized))return undefined;
    }
    if (options.readMaterial) {
      try {
        entry.normalized = await options.readMaterial(entry.normalized);
        if (entry.normalized.reading?.status === 'unavailable') throw new Error(`Paper body unavailable: ${entry.normalized.reading.failure}`);
        entry.fingerprint = fingerprintItem(entry.normalized);
        if (existingFingerprints?.get(entry.slug) === entry.fingerprint) { skippedUnchanged += 1; return undefined; }
      } catch (error) { processingFailed.push({ item: entry.original, error: String(error) }); return undefined; }
    }
    return entry;
  });
  pending.splice(0);
  for (const entry of prepared) {
    if (!entry) continue;
    const { normalized, effective, slug } = entry;
    const provisional = toEvent(normalized, effective, { summary: normalized.abstract ?? "", significance: "" },
      normalized.eventType, slug);
    if (options.beforeEnrich && !await options.beforeEnrich(provisional, normalized)) continue;
    pending.push(entry);
  }

  // Research items now get all four extractions in ONE network round-trip via
  // enrichResearchItem (summary+zh, AI/human attribution, entities, direction).
  // Ecosystem events still use the per-field calls: their metadata shape varies
  // by event class and has no merged equivalent. A small concurrency window
  // keeps a batch fast without hammering the provider.
  const LLM_CONCURRENCY = 4;
  const results = await mapWithConcurrency(pending, LLM_CONCURRENCY, async (entry) => {
    try {
      return await withLLMBudget(`enrich:${entry.slug}`, async () => {
        try {
          const eventType = entry.normalized.eventType ?? "Research";

          if (eventType === "Research") {
            const merged = await enrichResearchItem(entry.normalized, entry.effective);
            if (merged) {
              return {
                text: {
                  summary: merged.summary,
                  significance: merged.significance,
                  titleZh: merged.titleZh,
                  summaryZh: merged.summaryZh,
                  significanceZh: merged.significanceZh,
                },
                metadata: undefined,
                contribution: merged.aiRole ? { en: merged.aiRole, zh: merged.aiRole.zh } : undefined,
                entities: merged.entities,
                direction: merged.direction,
              };
            }
            // Fallback: a failed/unparseable merged reply must not lose the event.
            // Individual callers keep their own retry and validation logic.
            const text = await summarize(entry.normalized, entry.effective);
            const contribution = await extractContribution(entry.normalized);
            const entities = await extractNamedEntities(entry.normalized);
            const direction = entry.effective.researchArea
              ? await classifyDirection({
                  title: entry.normalized.title,
                  summary: text.summary,
                  researchArea: entry.effective.researchArea,
                  subArea: entry.effective.subArea,
                })
              : undefined;
            return { text, metadata: undefined, contribution, entities, direction };
          }

          const text = await summarize(entry.normalized, entry.effective);
          const metadata = await extractEcosystemMetadata(entry.normalized, eventType);
          const entities = await extractNamedEntities(entry.normalized);
          return { text, metadata, contribution: undefined, entities, direction: undefined };
        } finally {
          remainingBudgets.set(entry.slug, remainingLLMTime());
        }
      });
    } catch (error) {
      processingFailed.push({ item: entry.original, error: String(error) });
      return undefined;
    }
  });

  pending.forEach((entry, index) => {
    const result = results[index];
    if (!result) return;
    fingerprints.push([entry.slug, entry.fingerprint]);
    sourceItems.set(entry.slug, entry.normalized);
    const direction = result.direction;
    accepted.push({
      ...toEvent(
        entry.normalized,
        entry.effective,
        result.text,
        entry.normalized.eventType,
        entry.slug,
        result.metadata,
        result.contribution,
        result.entities
      ),
      ...(direction ? { direction } : {}),
    });
    trace.push({
      step: "classify+summarize",
      detail: `"${entry.normalized.title}" -> ${entry.normalized.eventType ?? "Research"} / ${entry.effective.researchArea}`,
    });
  });

  if (skippedUnchanged > 0) {
    trace.push({
      step: "skip-unchanged",
      detail: `${skippedUnchanged} items already stored with identical source text; LLM summarization skipped`,
    });
  }

  trace.push({
    step: "emit",
    detail: `${accepted.length} research events produced, ${rejected.length} items rejected`,
  });

  return { accepted, rejected, processingFailed, remainingBudgets, trace, fingerprints, sourceItems, latestSeenDate };
}

/** Runs `fn` over `items` with at most `limit` promises in flight, keeping input order. */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

function normalize(item: RawResearchItem): RawResearchItem {
  return {
    ...item,
    title: item.title.trim(),
    abstract: item.abstract?.trim(),
    authors: item.authors ?? [],
    source: item.source || "unknown",
  };
}

function sourceTypeOf(item: Pick<RawResearchItem, "sourceType" | "source">): SourceType {
  if (item.sourceType) return item.sourceType;
  const s = item.source.toLowerCase();
  if (s.includes("arxiv")) return "arxiv";
  if (s.includes("github")) return "github";
  if (s.includes("conference") || s.includes("neurips") || s.includes("icml") || s.includes("iclr")) {
    return "conference";
  }
  if (s.includes("demo")) return "demo";
  return "blog";
}

/**
 * `paperUrl` is what the trust model reads as "a research record exists"
 * (E2). A news article, blog post or repository is a source link, not a
 * paper, so only paper venues may fill this field — otherwise every ingested
 * item is graded E2 no matter who published it.
 */
export function paperUrlFor(item: Pick<RawResearchItem, "url" | "sourceType" | "source">): string | undefined {
  if (!item.url) return undefined;
  const type = sourceTypeOf(item);
  if (type === "arxiv") return item.url.replace(/v\d+$/, "");
  return type === "conference" ? item.url : undefined;
}

/** Stable 6-char hash so a disambiguated slug does not depend on ordering. */
function shortHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36).padStart(6, "0").slice(0, 6);
}

/**
 * Slug for a new item. Two records with the same headline from different
 * sources must not silently collapse into one event, and a title that
 * slugifies to nothing (e.g. all non-ASCII) must not produce `/research/`.
 */
export function eventSlug(
  item: Pick<RawResearchItem, "title"> & Partial<Pick<RawResearchItem, "url" | "id">>,
  takenBy?: Map<string, string>
): string {
  const identity = item.url ?? item.id ?? item.title;
  const base = slugify(item.title) || `event-${shortHash(identity)}`;
  const owner = takenBy?.get(base);
  const slug = owner !== undefined && owner !== identity ? `${base}-${shortHash(identity)}` : base;
  takenBy?.set(slug, identity);
  return slug;
}

function toEvent(
  item: RawResearchItem,
  classification: Classification,
  text: {
    summary: string;
    significance: string;
    titleZh?: string;
    summaryZh?: string;
    significanceZh?: string;
  },
  eventType: EventType = "Research",
  slug: string,
  metadata?: ExtractedMetadata,
  contribution?: ExtractedContribution,
  entities?: EventEntities
): ResearchEvent {
  const now = new Date().toISOString();
  const date = item.publishedAt ?? now.slice(0, 10);
  const isDemo = item.source.toLowerCase().includes("demo");
  const attributed =
    contribution && contribution.en.level !== "not_applicable" ? contribution : undefined;
  const event: ResearchEvent = {
    id: `evt_${item.id}`,
    title: item.title,
    slug,
    summary: text.summary,
    significance: text.significance,
    date,
    eventType,
    lab: item.lab,
    // Ecosystem classes (People / Institutions / Funding / Policy) record an
    // event class, not a research direction: showing one on them would invent
    // a direction the source never declared.
    researchArea: eventType === "Research" ? classification.researchArea : undefined,
    subArea: eventType === "Research" ? classification.subArea : undefined,
    sourceType: sourceTypeOf(item),
    sourceTier: item.sourceTier,
    sourceUrl: item.url ?? "",
    originalSource: item.originalSource,
    reading: compactReading(item.reading),
    paperUrl: paperUrlFor(item),
    githubUrl: item.githubUrl,
    authors: item.authors ?? [],
    relatedWorks: [],
    isDemo,
    metadata: metadata?.en,
    entities,
    aiRole: attributed
      ? { level: attributed.en.level, description: attributed.en.description }
      : undefined,
    humanContribution: attributed?.en.humanContribution,
    // Everything the pipeline emits is automated until a human reviews it.
    provenance: "automated",
    // Chinese is generated in the same LLM call, so the zh UI never falls back
    // to English for auto-ingested entries.
    translations:
      text.titleZh || text.summaryZh || text.significanceZh
        ? {
            zh: {
              title: text.titleZh,
              summary: text.summaryZh,
              significance: text.significanceZh,
              metadata: metadata?.zh,
              aiRoleDescription: attributed?.zh?.description,
              humanContribution: attributed?.zh?.humanContribution,
            },
          }
        : metadata?.zh || attributed?.zh
          ? {
              zh: {
                metadata: metadata?.zh,
                aiRoleDescription: attributed?.zh?.description,
                humanContribution: attributed?.zh?.humanContribution,
              },
            }
          : undefined,
    lastSyncedAt: now,
    createdAt: now,
    updatedAt: now,
  };
  // Derive verification/evidence labels so pipeline output carries the same
  // trust model as curated entries (claims stay claims).
  return applyTrustModel(event);
}

export { classifyItem } from "./classifier";
export { summarize } from "./summarizer";

