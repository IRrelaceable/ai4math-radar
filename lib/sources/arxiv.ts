import type { RawResearchItem, ResearchEvent } from "@/types";
import { eventLinkOf } from "@/lib/event-id";
import { arxivVersionOf } from "@/lib/utils";
import type { ResearchSource } from "./index";
import { sourceFetch } from "./http";

/**
 * arXiv source (V2 - first real research source).
 *
 * Queries the public arXiv API (export.arxiv.org) for AI4Math-adjacent
 * categories and returns raw items newest first. No third-party dependency:
 * the Atom feed is parsed with a small regex parser.
 */
const ARXIV_API = "https://export.arxiv.org/api/query";

/**
 * AI4Math arXiv scope. The formal-methods/logic categories (cs.LO, math.LO,
 * cs.FM, cs.SC) are scanned in full — AI4Math work lands there natively. The
 * big ML categories (cs.AI, cs.CL, cs.LG) only contribute papers whose TITLE
 * carries math vocabulary: without that anchor, hundreds of robotics/MoE/
 * efficiency papers per run diluted the pool and leaked past any keyword gate.
 *
 * arXiv stems non-wildcard terms but matches wildcards against the raw token,
 * so `ti:conjecture*` and `ti:formaliz*` return zero: "conjectures" stems to
 * "conjectur" and "formalization" to "formal". The singular forms below are
 * what the index actually answers to; `ti:autoformalization` alone has ~60
 * cs.AI hits that the old wildcard never surfaced.
 */
export const DEFAULT_ARXIV_QUERY =
  "(cat:cs.LO OR cat:math.LO OR cat:cs.FM OR cat:cs.SC) " +
  "OR ((cat:cs.AI OR cat:cs.CL OR cat:cs.LG) AND " +
  "(ti:math* OR ti:proof* OR ti:lean* OR ti:conjecture OR ti:theorem* " +
  "OR ti:olympiad OR ti:formalization OR ti:formalisation OR ti:autoformalization " +
  "OR ti:mathemat* OR ti:algebra* OR ti:geometr* " +
  "OR ti:combinator* OR ti:number-theory OR ti:putnam OR ti:minerva " +
  "OR ti:counterexample " +
  "OR abs:\"theorem proving\" OR abs:autoformalization OR abs:\"formal proof\"))";

export interface ArxivSourceOptions {
  /** Resume an unfinished discovery partition without restarting its newest page. */
  startOffset?: number;
  /** Stop the source run without advancing its cursor when retry waits exceed this budget. */
  retryBudgetMs?: number;
  query?: string;
  /** Injected for tests; defaults to the public arXiv API. */
  fetchFn?: typeof sourceFetch;
  /** Injected for tests so retry backoff doesn't slow the suite. */
  sleepFn?: (ms: number) => Promise<void>;
}

function decodeXml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function tag(block: string, name: string): string | undefined {
  const match = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`));
  return match ? match[1].trim() : undefined;
}

/** Parse one arXiv Atom <entry> block into a RawResearchItem. */
export function parseArxivEntry(block: string): RawResearchItem | null {
  const id = tag(block, "id");
  const title = tag(block, "title");
  if (!id || !title) return null;

  const fullId = id.replace(/^.*\/abs\//, "");
  const arxivId = fullId.replace(/v\d+$/, "");
  const published = tag(block, "published") ?? "";
  const updated = tag(block, "updated");
  const version = Number(/v(\d+)$/.exec(fullId)?.[1] ?? 1);
  const revision = version > 1 && Boolean(updated);
  const summary = decodeXml(tag(block, "summary") ?? "");
  const comment = decodeXml(tag(block, "arxiv:comment") ?? "");
  const authors = [...block.matchAll(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/g)]
    .map((m) => decodeXml(m[1]))
    .slice(0, 12);

  return {
    id: `arxiv-${revision ? fullId : arxivId}`,
    title: decodeXml(title),
    abstract: revision && comment ? [summary, `arXiv comment: ${comment}`].filter(Boolean).join("\n\n") : summary || undefined,
    url: `https://arxiv.org/abs/${revision ? fullId : arxivId}`,
    githubUrl: extractGithub(tag(block, "summary") ?? ""),
    source: "arXiv",
    sourceTier: "S0",
    publishedAt: (revision ? updated! : published).slice(0, 10) || undefined,
    authors,
  };
}

function extractGithub(summary: string): string | undefined {
  const match = summary.match(/https?:\/\/github\.com\/[\w.-]+\/[\w.-]+/);
  return match?.[0];
}

function parseArxivFeed(xml: string): RawResearchItem[] {
  return (xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? []).flatMap((entry) => parseArxivEntry(entry) ?? []);
}

/**
 * arXiv throttles bursts with HTTP 429, and a throttle can outlast a single
 * minute (it has locked this project out for days). A daily scheduled run must
 * keep trying well past the old ~100-second budget, and must obey arXiv's own
 * `Retry-After` when the API sends one.
 */
const RETRY_DELAYS_MS = [15_000, 60_000, 180_000, 300_000];
export class ArxivRetryBudgetError extends Error {
  retryAt?: string;
  httpStatus?: number;
}

/**
 * The API hard-caps any single response at 2000 records; one page is kept at
 * 200 so a multi-week backlog is paged instead of silently truncated. The old
 * single request with `max_results=limit` lost the middle of the backlog and
 * then advanced the cursor past it.
 */
const PAGE_SIZE = 200;
const MAX_PAGES = 10;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** `Retry-After` is either delta-seconds or an HTTP date. */
function retryAfterMs(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - Date.now());
}

export function createArxivSource(options: ArxivSourceOptions = {}): ResearchSource {
  const { query = DEFAULT_ARXIV_QUERY, fetchFn = sourceFetch, sleepFn = sleep, retryBudgetMs = 180_000, startOffset = 0 } = options;
  return {
    id: "arxiv",
    label: "arXiv (cs.LO / math.LO / cs.AI)",
    sourceTier: "S0",
    async fetchRecent(fetchOptions = {}) {
      const limit = fetchOptions.limit ?? 25;
      const since = fetchOptions.since;
      const pageSize = Math.min(limit, PAGE_SIZE);
      const collected: RawResearchItem[] = [];
      const deadline = Date.now() + retryBudgetMs;
      let retryAt: string | undefined;
      let failureReason = '';
      let retryStatus: number | undefined;
      const waitForRetry = async (ms: number) => {
        if (ms >= deadline - Date.now()) {
          const error = new ArxivRetryBudgetError('arXiv retry budget exhausted; source cursor must be retained for a later run' +
            (failureReason ? ` (${failureReason})` : ''));
          error.retryAt = retryAt;
          error.httpStatus = retryStatus;
          throw error;
        }
        await sleepFn(ms);
      };

      for (let page = 0; page < MAX_PAGES && collected.length < limit; page++) {
        if (page > 0) await waitForRetry(3000);
        const url =
          `${ARXIV_API}?search_query=${encodeURIComponent(query)}` +
          `&start=${startOffset + page * pageSize}&max_results=${pageSize}` +
          `&sortBy=lastUpdatedDate&sortOrder=descending`;

        let lastStatus = 0;
        let items: RawResearchItem[] | undefined;

        for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
          try {
            if (Date.now() >= deadline) throw new ArxivRetryBudgetError('arXiv source budget exhausted');
            const response = await fetchFn(url, {
              headers: { "User-Agent": "AI4Math-Research-Tracker/0.1" },
              signal: AbortSignal.timeout(Math.max(1, Math.min(60_000, deadline - Date.now()))),
            });

            if (!response.ok) {
              lastStatus = response.status;
              retryStatus = response.status;
              failureReason = `HTTP ${response.status}`;
              const retryable = response.status === 429 || response.status === 503;
              if (!retryable || attempt === RETRY_DELAYS_MS.length) break;
              const wait =
                retryAfterMs(response.headers?.get?.("retry-after") ?? null) ??
                RETRY_DELAYS_MS[attempt];
              retryAt = new Date(Date.now() + wait).toISOString();
              await response.body?.cancel();
              await waitForRetry(wait);
              continue;
            }

            const xml = await response.text();
            if (!/<(?:feed|entry)(?:\s|\/?>)/i.test(xml) || /arxiv\.org\/api\/errors/i.test(xml)) {
              throw new Error('arXiv returned an invalid feed or query error');
            }
            items = parseArxivFeed(xml);
            break;
          } catch (error) {
            if (error instanceof ArxivRetryBudgetError) throw error;
            failureReason = String(error);
            retryStatus = undefined;
            retryAt = undefined;
            // Network timeouts and resets are as transient as a 429.
            if (attempt === RETRY_DELAYS_MS.length) throw error;
            await waitForRetry(RETRY_DELAYS_MS[attempt]);
          }
        }

        if (!items) {
          throw new Error(
            `arXiv API returned ${lastStatus} after ${RETRY_DELAYS_MS.length} retries`
          );
        }

        const matched = since
          ? items.filter((item) => !item.publishedAt || item.publishedAt >= since)
          : items;
        collected.push(...matched);

        const oldest = items.at(-1)?.publishedAt;
        // A short page means the archive is exhausted; an item before `since`
        // means the rest of the backlog is already stored.
        if (items.length < pageSize) break;
        if (since && oldest && oldest < since) break;
      }

      return collected.slice(0, limit);
    },
  };
}

export const arxivSource = createArxivSource();

/** Build the watch list from archived primary records, including legacy DOI aliases. */
export function archivedArxivPapers(events: Iterable<ResearchEvent>) {
  const papers = new Map<string, { version: number; firstDate: string }>();
  for (const event of events) {
    if (event.sourceTier === "S3" || eventLinkOf(event)?.kind === "report") continue;
    for (const url of [event.sourceUrl, event.paperUrl]) {
      const work = arxivVersionOf(url);
      if (!work) continue;
      const previous = papers.get(work.id);
      papers.set(work.id, {
        version: Math.max(previous?.version ?? 0, work.version),
        firstDate: previous && previous.firstDate < event.date ? previous.firstDate : event.date,
      });
    }
  }
  return papers;
}

/** Query by archived ID so changes outside the discovery categories still arrive. */
export function createArxivFollowupSource(
  archived: () => Iterable<ResearchEvent>,
  { fetchFn = sourceFetch, sleepFn = sleep }: Omit<ArxivSourceOptions, "query"> = {}
): ResearchSource {
  return {
    id: "arxiv-followups",
    label: "arXiv (archived paper revisions)",
    sourceTier: "S0",
    async fetchRecent({ since } = {}) {
      const cutoff = since ?? new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
      const papers = archivedArxivPapers(archived());
      const ids = [...papers.keys()].sort();
      const changes = new Map<string, RawResearchItem>();
      const batchSize = 75;
      for (let index = 0; index < ids.length; index += batchSize) {
        const batch = ids.slice(index, index + batchSize);
        // arXiv asks for one connection and at least three seconds between calls.
        await sleepFn(3000);
        const query = new URLSearchParams({ id_list: batch.join(","), max_results: String(batch.length) });
        const response = await fetchFn(`${ARXIV_API}?${query}`, {
          headers: { "User-Agent": "AI4Math-Research-Tracker/0.1" },
          signal: AbortSignal.timeout(60_000),
        });
        if (!response.ok) throw new Error(`arXiv revision query returned HTTP ${response.status}`);
        const xml = await response.text();
        if (!/<feed\b/i.test(xml)) throw new Error("arXiv revision query did not return an Atom feed");
        const requested = new Set(batch);
        for (const item of parseArxivFeed(xml)) {
          const work = arxivVersionOf(item.url);
          const previous = work && papers.get(work.id);
          if (work && requested.has(work.id) && previous && work.version > previous.version &&
            item.publishedAt && item.publishedAt >= cutoff && item.publishedAt >= previous.firstDate) {
            changes.set(work.id, item);
          }
        }
      }
      return [...changes.values()];
    },
  };
}
