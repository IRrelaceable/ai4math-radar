import { paperDois, normalizeDoi } from "@/lib/doi";
import { eventLinkOf } from "@/lib/event-id";
import type { RawResearchItem, ResearchEvent } from "@/types";
import type { ResearchSource } from "./index";
import { sourceFetch } from "./http";
import { decodeEntities } from "./rss";

interface DateParts { "date-parts"?: number[][] }

interface Work {
  DOI?: string;
  title?: string[];
  abstract?: string;
  published?: DateParts;
  issued?: DateParts;
  "published-online"?: DateParts;
  "update-to"?: { DOI?: string; type?: string; updated?: DateParts }[];
}

const PAGE_SIZE = 100;

export function archivedCrossrefPapers(events: Iterable<ResearchEvent>): Map<string, ResearchEvent> {
  const papers = new Map<string, ResearchEvent>();
  for (const event of events) {
    const kind = eventLinkOf(event)?.kind;
    if (event.sourceTier === "S3" || kind === "report" || kind === "correction" || kind === "retraction") continue;
    for (const doi of paperDois(event)) {
      if (!/^10\.(?:48550|5281)\//.test(doi)) papers.set(doi, event);
    }
  }
  return papers;
}

function fullDate(...fields: (DateParts | undefined)[]): string | undefined {
  for (const field of fields) {
    const [year, month, day] = field?.["date-parts"]?.[0] ?? [];
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) continue;
    const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const parsed = new Date(`${date}T00:00:00Z`);
    if (Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === date) return date;
  }
  return undefined;
}

function noticeItem(work: Work, papers: Map<string, ResearchEvent>): RawResearchItem | undefined {
  const doi = normalizeDoi(work.DOI);
  const title = typeof work.title?.[0] === "string" ? decodeEntities(work.title[0]).trim() : "";
  if (!doi || !title || !Array.isArray(work["update-to"])) return undefined;
  const linked = work["update-to"].flatMap((relation) => {
    const target = normalizeDoi(relation.DOI);
    const kind: "correction" | "retraction" | undefined = relation.type === "retraction" ? "retraction" :
      ["correction", "erratum", "corrigendum"].includes(relation.type ?? "") ? "correction" : undefined;
    return target && target !== doi && kind && papers.has(target) ? [{ target, kind, updated: relation.updated }] : [];
  });
  const kinds = new Set(linked.map(({ kind }) => kind));
  const titleKind = /^retraction\b/i.test(title) ? "retraction" :
    /^(?:(?:publisher.?s?\s+)?correction|erratum|corrigendum|department of error)\b/i.test(title) ? "correction" : undefined;
  if (titleKind && !kinds.has(titleKind)) return undefined;
  const singleTarget = new Set(linked.map(({ target }) => target)).size === 1;
  const kind = kinds.size === 1 ? linked[0].kind : singleTarget ? titleKind : undefined;
  if (!kind) return undefined;
  const selected = linked.filter((row) => row.kind === kind);
  const relationDates = [...new Set(selected.flatMap(({ updated }) => fullDate(updated) ?? []))];
  const date = fullDate(work["published-online"], work.published, work.issued) ?? (relationDates.length === 1 ? relationDates[0] : undefined);
  if (!date) return undefined;
  const targetDois = [...new Set(selected.map(({ target }) => target))].sort();
  const referenceUrls = targetDois.map((target) => `https://doi.org/${target}`);
  const description = typeof work.abstract === "string"
    ? decodeEntities(work.abstract.replace(/<[^>]+>/g, " ")).trim().slice(0, 2500) : "";
  const context = papers.get(targetDois[0]);
  const updatedWorks = targetDois.map((target) => `${papers.get(target)?.title ?? target} (${target})`);
  return {
    id: `crossref-update:${doi}`, title, url: `https://doi.org/${doi}`, publishedAt: date,
    abstract: `Crossref registers this notice as a ${kind} of ${updatedWorks.join("; ")}.${description ? ` ${description}` : ""}`,
    source: "Crossref (publisher notices)", sourceType: "conference", sourceTier: "S0", eventType: "Research",
    researchArea: context?.researchArea, allowNonAI4Math: true, referenceUrls,
    publicationUpdate: { kind, targetDois },
  };
}

async function readCrossrefPage(url: string, fetchFn: typeof sourceFetch, sleep: (ms: number) => Promise<void>) {
  const delays = [1500, 4000, 10000];
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetchFn(url, {
      headers: { Accept: "application/json", "User-Agent": "AI4Math-Ecosystem-Radar/0.1" },
      signal: AbortSignal.timeout(15000),
    });
    if (response.ok) return response.json() as Promise<{ message?: { items?: Work[]; "next-cursor"?: string } }>;
    await response.body?.cancel();
    const retry = response.headers.get("Retry-After");
    const retryMs = retry && /^\d+(?:\.\d+)?$/.test(retry) ? Number(retry) * 1000 : retry ? Date.parse(retry) - Date.now() : NaN;
    const delay = Number.isFinite(retryMs) ? Math.max(1000, retryMs) : delays[attempt];
    if (![429, 503].includes(response.status) || attempt >= delays.length || delay > 30_000) {
      throw new Error(`Crossref update query returned HTTP ${response.status}`);
    }
    await sleep(delay);
  }
}

/** Search by registered DOI relationship, independent of publisher or discipline. */
export function createCrossrefUpdateSource(
  archive: () => Iterable<ResearchEvent>, fetchFn = sourceFetch,
  sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
): ResearchSource {
  return {
    id: "crossref", label: "Crossref (editorial updates by DOI)", sourceTier: "S0",
    async fetchRecent({ since, limit } = {}) {
      const papers = archivedCrossrefPapers(archive());
      const dois = [...papers.keys()].sort();
      const notices = new Map<string, RawResearchItem>();
      // Equal filters are ORed by Crossref. Limit encoded URL size across batches.
      for (let offset = 0; offset < dois.length; offset += 10) {
        const filter = dois.slice(offset, offset + 10).map((doi) => `updates:${doi}`).join(",");
        let cursor = "*";
        const visited = new Set<string>();
        while (true) {
          const params = new URLSearchParams({ filter, rows: String(PAGE_SIZE), cursor });
          const body = await readCrossrefPage(`https://api.crossref.org/works?${params}`, fetchFn, sleep);
          const items = body.message?.items;
          if (!Array.isArray(items)) throw new Error("Crossref returned an invalid work list");
          for (const work of items) {
            const notice = noticeItem(work, papers);
            if (notice && (!since || notice.publishedAt! >= since)) notices.set(notice.id, notice);
          }
          if (items.length < PAGE_SIZE) break;
          const next = body.message?.["next-cursor"];
          if (!next || visited.has(next)) throw new Error("Crossref returned an invalid update cursor");
          visited.add(next);
          cursor = next;
        }
      }
      return [...notices.values()].sort((a, b) => b.publishedAt!.localeCompare(a.publishedAt!) || a.id.localeCompare(b.id))
        .slice(0, limit ?? notices.size);
    },
  };
}
