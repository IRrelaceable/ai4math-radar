import type { RawResearchItem } from "@/types";
import type { ResearchSource } from "./index";
import type { SourceDefinition } from "./catalog";
import { sourceFetch } from "./http";
import { createSitemapSource } from "./sitemap";

const ORIGINAL_PAGE = "https://axiommath.ai/research/the-minimal-model-program-formalized/";
const REPO_API = "https://api.github.com/repos/AxiomMath/MMP";
const REPO_URL = "https://github.com/AxiomMath/MMP";
const README_URL = "https://raw.githubusercontent.com/AxiomMath/MMP/main/README.md";
const OPENAI_MATH = "https://github.com/openai/math";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Parse the GitHub-hosted README that accompanies Axiom's Lean MMP release.
 *
 * The item keeps the original axiommath.ai URL so identity, audit and UI links
 * stay on the publisher's page. The README is only the fallback transport;
 * its repository URL and release date remain attached as source evidence.
 */
export function parseAxiomMirror(readme: string, createdAt: string): RawResearchItem[] {
  const publishedAt = createdAt.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(publishedAt)) return [];
  const title = /^#\s+(.+)$/m.exec(readme)?.[1]?.trim() || "The Minimal Model Program, Formalized in Lean";
  const opening = readme.split(/\n{2,}/).map((block) => block.replace(/\s+/g, " ").trim())
    .find((block) => /formalization of the minimal model program/i.test(block)) ?? "";
  const follow = readme.split(/(?<=[.!?])\s+/).map((sentence) => sentence.replace(/\s+/g, " ").trim())
    .find((sentence) => /The four-dimensional theorem follows OpenAI/i.test(sentence)) ?? "";
  if (!opening || !follow || !/Lean/i.test(`${opening} ${follow}`)) return [];
  return [{
    id: "axiom-mmp-lean-github-mirror",
    title,
    abstract: `${opening}\n${follow}`.slice(0, 3000),
    url: ORIGINAL_PAGE,
    publishedAt,
    source: "Axiom Math (GitHub mirror)",
    sourceId: "axiom-research",
    sourceType: "blog",
    sourceTier: "S1",
    eventType: "Research",
    allowNonAI4Math: true,
    researchArea: "Theorem Proving & Formal Mathematics",
    referenceUrls: [ORIGINAL_PAGE, REPO_URL, README_URL],
    // The README explicitly names an OpenAI 2026 manuscript as the basis for
    // the four-dimensional theorem. Binding that named artifact to the release
    // line is source-adapter evidence, not an inferred GitHub citation.
    responseEvidence: { kind: "response", targetUrl: OPENAI_MATH },
  }];
}

export function createAxiomMirrorSource(fetchFn: FetchLike = sourceFetch): ResearchSource {
  const open = async (url: string) => {
    const request = () => fetchFn(url, { signal: AbortSignal.timeout(45_000) });
    let response: Response | undefined;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const candidate = await request();
        if (candidate.ok) return candidate;
        if (![429, 500, 502, 503, 504].includes(candidate.status)) return candidate;
        await candidate.body?.cancel();
      } catch { /* retry once through the local proxy */ }
    }
    return response;
  };
  return {
    id: "axiom-research-mirror",
    label: "Axiom research (GitHub-hosted release README)",
    async fetchRecent({ limit } = {}) {
      const [repository, readme] = await Promise.all([open(REPO_API), open(README_URL)]);
      if (!repository || !readme) throw new Error("Axiom GitHub mirror was unreachable after a retry");
      if (!repository.ok || !readme.ok) {
        await repository.body?.cancel();
        await readme.body?.cancel();
        throw new Error(`Axiom GitHub mirror returned HTTP ${repository.status}/${readme.status}`);
      }
      const metadata = await repository.json() as { created_at?: string };
      const items = parseAxiomMirror(await readme.text(), metadata.created_at ?? "");
      if (!items.length) throw new Error("Axiom GitHub mirror did not expose the expected release README");
      return items.slice(0, limit ?? items.length);
    },
  };
}

type AxiomDefinition = Pick<SourceDefinition,
  "id" | "label" | "url" | "pathPattern" | "sourceType" | "defaultEventType" |
  "defaultResearchArea" | "sourceTier" | "allowNonAI4Math" | "includeKeywords" |
  "excludeKeywords" | "matchTitleOnly" | "eventTypeRules" | "maxPages">;

interface AxiomSourceOptions {
  fetchFn?: FetchLike;
  /** Injected in tests; production uses the configured sitemap adapter. */
  primary?: ResearchSource;
}

/**
 * Prefer Axiom's own sitemap. When that host is unreachable, fall back to the
 * GitHub-hosted README of the same release and flag the source as partially
 * fetched so sync never reports a clean official-source sweep.
 */
export function createAxiomResearchSource(
  definition: AxiomDefinition,
  { fetchFn = sourceFetch, primary }: AxiomSourceOptions = {}
): ResearchSource {
  const official = primary ?? createSitemapSource({
    id: definition.id,
    label: definition.label,
    sitemapUrl: definition.url,
    pathPattern: definition.pathPattern,
    sourceType: definition.sourceType,
    defaultEventType: definition.defaultEventType,
    defaultResearchArea: definition.defaultResearchArea,
    sourceTier: definition.sourceTier,
    allowNonAI4Math: definition.allowNonAI4Math,
    includeKeywords: definition.includeKeywords,
    excludeKeywords: definition.excludeKeywords,
    matchTitleOnly: definition.matchTitleOnly,
    eventTypeRules: definition.eventTypeRules,
    maxPages: definition.maxPages,
    fetchFn: (input, init) => fetchFn(String(input), init),
  });
  const mirror = createAxiomMirrorSource(fetchFn);
  const source: ResearchSource = {
    id: definition.id,
    label: definition.label,
    sourceTier: definition.sourceTier,
    defaultEventType: definition.defaultEventType,
    defaultResearchArea: definition.defaultResearchArea,
    async fetchRecent(options) {
      let primaryError: unknown;
      try {
        const items = await official.fetchRecent(options);
        if (items.length) {
          source.lastFetchIssue = undefined;
          return items;
        }
        primaryError = new Error("Axiom sitemap returned no items");
      } catch (error) {
        primaryError = error;
      }
      try {
        const items = await mirror.fetchRecent(options);
        source.lastFetchIssue = `Axiom sitemap unavailable (${String(primaryError)}); used the GitHub-hosted release README`;
        return items;
      } catch (mirrorError) {
        throw new Error(`Axiom sitemap failed (${String(primaryError)}); GitHub mirror also failed (${String(mirrorError)})`);
      }
    },
  };
  return source;
}
