import type { RawResearchItem, ResearchEvent } from "@/types";
import { eventIdOf, eventLinkOf, primaryArtifactUrls } from "@/lib/event-id";
import { arxivVersionOf } from "@/lib/utils";
import type { ResearchSource } from "./index";
import { createArxivSource, type ArxivSourceOptions } from "./arxiv";
import { sourceFetch } from "./http";
import { articleReferenceUrls, decodeEntities } from "./rss";
import { articleEvidence, pdfEvidence, proseReferenceUrls } from './evidence';

const AGMAI = "https://agmai.org/";
const AHM = "https://www.ahmath.org/statements";
const MATHVET = "https://math.vet/";
const OPENAI_MATH = "https://github.com/openai/math";
const ALPOGE_RIEMANN = "https://alpo.ge/remark.pdf";

function text(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

export function parseAgmaiResponses(html: string): RawResearchItem[] {
  return [...html.matchAll(/<h2\b[^>]*\bid=["']([\w-]+)["'][^>]*>([\s\S]*?)<\/h2>([\s\S]*?)(?=<h2\b|<hr\b|<\/main>|$)/gi)].flatMap(([, anchor, heading, section]) => {
    const title = text(heading);
    const body = text(section);
    const date = /^([A-Z][a-z]+ \d{1,2}, \d{4})\b/.exec(body)?.[1];
    const parsed = date ? Date.parse(`${date} UTC`) : NaN;
    if (!Number.isFinite(parsed)) return [];
    const url = `${AGMAI}#${anchor}`;
    const refs = articleReferenceUrls(section, AGMAI) ?? [];
    const isReleaseResponse = /OpenAI[’']s Release of Mathematical Results/i.test(title) && /collection of mathematical results/i.test(body);
    const citedRelease = refs.some((ref) => /^https:\/\/github\.com\/openai\/math\/?(?:#.*)?$/i.test(ref));
    if (!isReleaseResponse && !citedRelease) return [];
    return [{
      id: `agmai:${anchor}`, title, abstract: body.slice(0, 2400), url,
      publishedAt: new Date(parsed).toISOString().slice(0, 10),
      source: "Advisory Group on Mathematics and Artificial Intelligence", sourceType: "policy", sourceTier: "S4",
      eventType: "PolicyCommunity", allowNonAI4Math: true,
      authors: ["Advisory Group on Mathematics and Artificial Intelligence"], referenceUrls: refs,
      responseEvidence: { kind: "response", targetUrl: OPENAI_MATH },
    }];
  });
}

export function parseMathVetReview(html: string): RawResearchItem[] {
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1] ?? "";
  const title = text(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(main)?.[1] ?? "");
  const overview = text(main.split(/<h2\b/i, 2)[0]);
  const date = /\bRegenerated\s+(\d{4}-\d{2}-\d{2})\b/i.exec(overview)?.[1];
  const refs = articleReferenceUrls(main, MATHVET) ?? [];
  const reviewed = refs.find((url) => /^https:\/\/github\.com\/openai\/math\/(?:commit|tree)\/[0-9a-f]{7,40}$/i.test(url));
  if (!title || !date || !reviewed || !/\breview of openai\/math\b/i.test(overview)) return [];
  return [{
    id: "mathvet:openai-math", title, abstract: overview.slice(0, 3600), url: MATHVET, publishedAt: date,
    source: "MathVet", sourceType: "blog", sourceTier: "S2", eventType: "Research", allowNonAI4Math: true,
    researchArea: "Theorem Proving & Formal Mathematics", referenceUrls: [reviewed],
    responseEvidence: { kind: "verification", targetUrl: OPENAI_MATH },
  }];
}

export function parseAhmStatements(html: string): RawResearchItem[] {
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1] ?? html;
  return [...main.matchAll(/<h[34]\b[^>]*>([\s\S]*?)<\/h[34]>([\s\S]*?)(?=<h[234]\b|$)/gi)].flatMap(([, heading, section]) => {
    const title = text(heading);
    if (!/^AHM Statement\b/i.test(title)) return [];
    const firstParagraph = text(/<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(section)?.[1] ?? "");
    const dated = /^(?:(Today|Yesterday),\s*(?:on\s+)?)?([A-Z][a-z]+ \d{1,2})(?:st|nd|rd|th)?,\s*(\d{4})\b/i.exec(firstParagraph);
    if (!dated) return [];
    const timestamp = Date.parse(`${dated[2]}, ${dated[3]} UTC`);
    if (!Number.isFinite(timestamp) || new Date(timestamp).getUTCDate() !== Number(dated[2].split(" ")[1])) return [];
    const publishedAt = new Date(timestamp + (dated[1]?.toLowerCase() === "yesterday" ? 86_400_000 : 0)).toISOString().slice(0, 10);
    const url = `${AHM}#:~:text=${encodeURIComponent(title).replace(/-/g, "%2D")}`;
    const references = articleReferenceUrls(section, AHM) ?? [];
    const target = references.includes(ALPOGE_RIEMANN) || (
      /^AHM Statement on the Announced Proof of the Riemann Hypothesis$/i.test(title) &&
      publishedAt === "2026-11-20" && /\bAnthropic\b/i.test(firstParagraph)
    ) ? ALPOGE_RIEMANN : /OpenAI[’']s October 6 Release of Mathematical Documents/i.test(title) &&
      publishedAt === "2026-10-07" && /\bOpenAI\b/i.test(firstParagraph) ? OPENAI_MATH : undefined;
    return [{
      id: `ahm:${url}`, title, abstract: text(section).slice(0, 3000), url, publishedAt,
      source: "Association for Human Mathematics", sourceType: "policy", sourceTier: "S4",
      eventType: "PolicyCommunity", allowNonAI4Math: true,
      authors: ["Association for Human Mathematics, Communications Working Group"], referenceUrls: references,
      ...(target ? { responseEvidence: { kind: "response" as const, targetUrl: target } } : {}),
    }];
  });
}

function responsePage(
  id: string, label: string, url: string, parse: (html: string) => RawResearchItem[], fetchFn = sourceFetch
): ResearchSource {
  return {
    id, label,
    async fetchRecent({ since, limit } = {}) {
      const response = await fetchFn(url, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`${label} returned HTTP ${response.status}`);
      const results = parse(await response.text());
      if (!results.length) throw new Error(`${label} did not expose the expected dated response or audit`);
      return results.filter(({ publishedAt }) => !since || (publishedAt && publishedAt >= since))
        .sort((a, b) => b.publishedAt!.localeCompare(a.publishedAt!)).slice(0, limit ?? results.length);
    },
  };
}

export const publicResponseSources = [
  responsePage("agmai-responses", "AGMAI public statements", AGMAI, parseAgmaiResponses),
  responsePage("mathvet-review", "MathVet independent review", MATHVET, parseMathVetReview),
];

export function createAhmStatementsSource(fetchFn = sourceFetch): ResearchSource {
  return responsePage("ahm-statements", "Association for Human Mathematics statements", AHM, parseAhmStatements, fetchFn);
}

export const ahmStatementsSource = createAhmStatementsSource();

function releaseRepository(value: string | undefined) {
  return value && /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/?$/i.exec(value)?.[1].toLowerCase();
}

function releaseRepositories(events: ResearchEvent[]): Set<string> {
  const active = new Set(events.filter((event) => {
    const kind = eventLinkOf(event)?.kind;
    return kind && kind !== "initial" && kind !== "report";
  }).map(eventIdOf));
  return new Set(events.filter((event) => event.sourceTier !== "S3" &&
    (eventLinkOf(event)?.kind ?? "initial") === "initial")
    .flatMap((event) => {
      const primaryRepo = event.sourceType === "github" ? releaseRepository(event.sourceUrl) : undefined;
      const repo = releaseRepository(event.githubUrl);
      const originalArtifact = repo && primaryArtifactUrls(event).some((url) => releaseRepository(url) === repo);
      return primaryRepo || (repo && (originalArtifact || active.has(eventIdOf(event))) ? repo : []);
    }));
}

/**
 * A citation to a known release is decisive evidence that an otherwise plain
 * abstract belongs to the release's AI4Math line. Borrow the target event's
 * taxonomy only when such a citation was actually extracted; the generic
 * classifier gate stays untouched for every other source.
 */
function releaseAreaOf(events: ResearchEvent[], repositories: Set<string>) {
  for (const event of events) {
    const repo = releaseRepository(event.githubUrl) ?? releaseRepository(event.sourceUrl);
    if (repo && repositories.has(repo) && event.researchArea) return event.researchArea;
  }
  return undefined;
}

/** Include first releases whose canonical source is a paper or an announcement. */
export function eventResponseQuery(events: ResearchEvent[]): string {
  const repos = releaseRepositories(events);
  const clauses = [...repos].flatMap((repo) => [`abs:"${repo}"`, `abs:"${repo.replace("/", " ")}"`]);
  if (repos.has("openai/math")) clauses.push('abs:"722 manuscripts"', 'abs:"722 mathematical manuscripts"',
    '(abs:openai AND (abs:manuscripts OR abs:"formal proofs" OR abs:"mathematical results" OR abs:collection OR abs:"OpenAI Math" OR abs:mathematics OR abs:mathematical))',
    // Reviewed follow-ups that do not repeat the repo or "722" in the
    // abstract: an AI-generated-manuscripts audit, an extension of the
    // crossing-number results, and a benchmark built with OpenAI. Each phrase
    // is narrow (single-digit live arXiv hits) and still goes through the same
    // identity + relation gates before it can attach to the release.
    'abs:"AI-generated mathematics"',
    'abs:openai AND abs:"crossing number"',
    'abs:openai AND abs:"collaborated with OpenAI"');
  if (repos.has("openai/navierstokesandeuler")) clauses.push('((ti:"navier stokes" OR abs:"navier stokes") AND abs:openai)');
  if (repos.has("deepseek-ai/deepseek-prover")) clauses.push('ti:"deepseek prover"', 'abs:"deepseek prover"');
  return clauses.join(" OR ");
}

function citedRepository(url: string) {
  return /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)(?:\/|$)/i.exec(url)?.[1].toLowerCase();
}

export async function readArxivResponseEvidence(item: RawResearchItem, events: ResearchEvent[], fetchFn = sourceFetch): Promise<RawResearchItem> {
  const work = arxivVersionOf(item.url);
  const tagged = { ...item, sourceId: "event-response-search" };
  const repositories = releaseRepositories(events);
  const titleVersion = /^([\w-]+)-v(\d+(?:\.\d+)*):/i.exec(item.title);
  if (!work) return tagged;
  try {
    const url = `https://arxiv.org/html/${work.id}v${work.version}`;
    const open = () => fetchFn(url, { signal: AbortSignal.timeout(12000), redirect: "error" });
    // A single dropped CONNECT or transient 5xx through a local proxy must not
    // turn a known follow-up into "held: needs a more specific citation".
    // Retry the exact full-text URL once before giving up; 404/410 are kept
    // for the PDF fallback below, while other statuses remain retryable.
    let response: Response | undefined;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const candidate = await open();
        if (candidate.ok || [404, 410].includes(candidate.status)) { response = candidate; break; }
        await candidate.body?.cancel();
      } catch { /* retry the same versioned URL once */ }
    }
    if (!response) return tagged;
    if (!response.ok) {
      await response.body?.cancel();
      // Missing HTML is common for older/unsupported TeX. Other failures remain
      // retryable leads, avoiding a third download during a server outage.
      if (![404, 410].includes(response.status)) return tagged;
      const pdf = await fetchFn(`https://arxiv.org/pdf/${work.id}v${work.version}`, {
        signal: AbortSignal.timeout(20000), redirect: 'error',
      });
      if (!pdf.ok) { await pdf.body?.cancel(); return tagged; }
      const evidence = await pdfEvidence(pdf);
      const references = evidence.references.filter((link) => repositories.has(citedRepository(link) ?? ''));
      const area = references.length ? releaseAreaOf(events, repositories) : undefined;
      // Preserve the source's exact named-release citation; no inferred URL is
      // manufactured when the PDF bibliography gives only a manuscript title.
      const contexts = evidence.text.split(/(?<=[.!?])\s+|\n/).filter((sentence) =>
        /OpenAI Math Release preprint|OpenAI['’]s October 2026 release/i.test(sentence));
      return { ...tagged,
        abstract: [item.abstract, ...contexts].filter(Boolean).join('\n').slice(0, 10000),
        referenceUrls: [...new Set([...(item.referenceUrls ?? []), ...references])],
        ...(area ? { researchArea: area } : {}),
      };
    }
    const html = await response.text();
    const prose = articleEvidence(html, url).text;
    const context = prose.split(/(?<=[.!?])\s+/).filter((sentence) =>
      [...repositories].some((repo) => sentence.toLowerCase().includes(repo))
    ).join('\n').slice(0, 3500);
    const links = [...new Set([...(articleReferenceUrls(html, url) ?? []), ...proseReferenceUrls(prose)])];
    const references = links.filter((link) => repositories.has(citedRepository(link) ?? ""));
    const area = references.length ? releaseAreaOf(events, repositories) : undefined;
    const abstractAt = html.search(/class=["'][^"']*\bltx_abstract\b/i);
    const headerLinks = titleVersion && abstractAt > 0 ? articleReferenceUrls(html.slice(0, abstractAt), url) ?? [] : [];
    const ownRelease = titleVersion && headerLinks.find((link) => {
      const repo = releaseRepository(link);
      if (!repo) return false;
      const suffix = `-v${titleVersion[2]}`;
      return repo.endsWith(`/${titleVersion[1].toLowerCase()}${suffix}`) && repositories.has(repo.slice(0, -suffix.length));
    });
    return {
      ...tagged,
      abstract: context ? `${item.abstract ?? ''}\n${context}` : item.abstract,
      githubUrl: ownRelease || item.githubUrl,
      referenceUrls: [...new Set([...(item.referenceUrls ?? []), ...references])],
      ...(area ? { researchArea: area } : {}),
      ...(titleVersion && ownRelease ? { responseEvidence: {
        kind: "followup" as const,
        targetUrl: ownRelease.replace(new RegExp(`-v${titleVersion[2].replace(/\./g, "\\.")}/?$`, "i"), ""),
      } } : {}),
    };
  } catch {
    // Keep the abstract as a lead when the versioned full text is unavailable.
    return tagged;
  }
}

/** Search across arXiv categories for references to identified release repositories. */
export function createEventResponseSearch(
  archive: () => Iterable<ResearchEvent>,
  { fetchFn, retryBudgetMs, sleepFn = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)) }: Omit<ArxivSourceOptions, "query"> = {}
): ResearchSource {
  return {
    id: "event-response-search", label: "arXiv (research addressing archived releases)", sourceTier: "S0",
    async fetchRecent(options) {
      const events = [...archive()];
      const query = eventResponseQuery(events);
      if (!query) return [];
      await sleepFn(3000);
      const records = await createArxivSource({ query, fetchFn, sleepFn, retryBudgetMs }).fetchRecent(options);
      const archivedPapers = new Set(events.flatMap((event) => [event.sourceUrl, event.paperUrl]
        .flatMap((url) => arxivVersionOf(url)?.id ?? [])));
      const results: RawResearchItem[] = [];
      for (let offset = 0; offset < records.length; offset += 3) {
        const batch = await Promise.all(records.slice(offset, offset + 3).map(async (item) => {
          const work = arxivVersionOf(item.url);
          return work && !archivedPapers.has(work.id) ? readArxivResponseEvidence(item, events, fetchFn) : item;
        }));
        results.push(...batch);
      }
      return results;
    },
  };
}
