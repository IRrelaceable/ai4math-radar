import type { RawResearchItem, ResearchEvent, Source, SourceType } from "@/types";
import { sourceLinkKey } from "@/lib/sourceLink";
import { sourceFetch } from "./http";
import { articleReferenceUrls, decodeEntities } from "./rss";
import { articleBody } from './articleBody';
import { eventLinkOf, primaryArtifactUrls } from '@/lib/event-id';

const MEDIA = /^(?:www\.)?(?:quantamagazine\.org|nature\.com|retractionwatch\.com)$/i;
const ANNOUNCEMENT = /^(?:(?:www\.)?openai\.com\/(?:index|research)\/[^/]+|(?:www\.)?anthropic\.com\/(?:news|research)\/[^/]+|deepmind\.google\/blog\/[^/]+)\/?$/i;
const CLAIM = /\b(?:posted|publish\w*|releas\w*|announc\w*|withdraw\w*|retract\w*|correc\w*|appoint\w*|award\w*|funded|issued|proves?|proved|showed|results?|proof|paper)\b|发布|公布|宣布|证明|成果|论文|撤回|撤稿|更正|任命|获奖|资助/i;
const ANCHOR = /\b(?:preprints?|manuscripts?|papers?|proofs?|statements?|policy|funding|appointments?|repositor(?:y|ies)|github|releas\w*|announc\w*|withdraw\w*|retract\w*|correc\w*|changelog)\b|论文|预印本|手稿|原文|官方|公告|声明|仓库|撤稿|更正|资助/i;
const WITHDRAWAL = /\b(?:withdraw\w*|retract\w*|correc\w*|erratu\w*)\b/i;
const BACKGROUND = /\b(?:earlier work|previous study|past research|building on|unrelated|background reading)\b|背景阅读|早期工作|此前研究|无关研究/i;

function publicHttps(raw: string, base?: string): URL | undefined {
  if (!URL.canParse(raw, base)) return undefined;
  const url = new URL(raw, base);
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
    !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) || /(?:^|\.)(?:localhost|local|internal)$/i.test(url.hostname)) return undefined;
  return url;
}

export function isNewsArticleUrl(raw: string): boolean {
  const url = publicHttps(raw);
  return Boolean(url && MEDIA.test(url.hostname) && /^\/(?:articles\/d41586-|\d{4}\/\d{2}\/\d{2}\/|[^/]+-\d{8}\/?$)/i.test(url.pathname));
}

interface OriginTarget {
  url: string;
  fetchUrl: string;
  tier: Source["tier"];
  sourceType: SourceType;
  archiveItem: boolean;
}

function originTarget(raw: string, base?: string): OriginTarget | undefined {
  const url = publicHttps(raw, base);
  if (!url) return undefined;
  const host = url.hostname.replace(/^www\./, "");
  const path = url.pathname.replace(/\/$/, "");
  const arxiv = host === "arxiv.org" ? /^\/(?:abs|pdf)\/(\d{4}\.\d{4,5}(?:v\d+)?)(?:\.pdf)?$/i.exec(path)?.[1] :
    host === "doi.org" ? /^\/10\.48550\/arxiv\.(\d{4}\.\d{4,5}(?:v\d+)?)$/i.exec(path)?.[1] : undefined;
  if (arxiv) {
    const address = `https://arxiv.org/abs/${arxiv}`;
    return { url: address, fetchUrl: address, tier: "S0", sourceType: "arxiv", archiveItem: true };
  }
  if (host === "github.com" && /^\/[\w.-]+\/[\w.-]+(?:\/(?:releases\/tag\/[^/]+|(?:blob|tree)\/[\w.-]+\/(?:[\w.-]*(?:history|changelog)[\w.-]*\.md|preprints\/[\w.-]+(?:\/[\w.-]+)*)))?$/i.test(path)) {
    const address = `https://github.com${path}`;
    return { url: address + url.hash, fetchUrl: address, tier: "S0", sourceType: "github", archiveItem: false };
  }
  if (ANNOUNCEMENT.test(host + path)) {
    const address = `https://${host}${path}/`;
    return { url: address, fetchUrl: address, tier: "S1", sourceType: "news", archiveItem: true };
  }
  if (host === "doi.org" && /^\/10\.\d{4,9}\/[\w.()/:;-]+$/i.test(path) && !/^\/10\.1038\/d41586-/i.test(path)) {
    const doi = path.slice(1);
    return { url: `https://doi.org/${doi}`, fetchUrl: `https://api.crossref.org/works/${encodeURIComponent(doi)}`,
      tier: "S0", sourceType: "conference", archiveItem: true };
  }
  return undefined;
}

/** Preserve the exact artifact (a repository's README and its changelog are distinct). */
function originalSourceKey(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  return sourceLinkKey(originTarget(raw)?.url ?? (publicHttps(raw) ? raw : undefined));
}

async function readPage(url: string, allowed: (url: string) => boolean, fetchPage: typeof sourceFetch): Promise<string | undefined> {
  const signal = AbortSignal.timeout(8000);
  try {
    // Each redirect is validated before following it. No links to arbitrary
    // hosts, nested redirects, or private services enter the fetch path.
    for (let redirects = 0; redirects <= 2 && allowed(url); redirects += 1) {
      const response = await fetchPage(url, { redirect: "manual", signal, headers: { "User-Agent": "AI4Math-Ecosystem-Radar/0.1" } });
      if (response.status >= 300 && response.status < 400) {
        const next = response.headers.get("location");
        await response.body?.cancel();
        if (!next) return undefined;
        url = new URL(next, url).href;
        continue;
      }
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        return undefined;
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let size = 0;
      let text = "";
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return text + decoder.decode();
          size += value.byteLength;
          if (size > 2_000_000) return undefined;
          text += decoder.decode(value, { stream: true });
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
    }
  } catch {
    // The report remains available even when the publisher has no public body.
  }
  return undefined;
}

function plain(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

function meta(html: string, names: string[]): string | undefined {
  const values = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const name of names) {
    const tag = values.find((value) => /(?:name|property)=["']([^"']+)["']/i.exec(value)?.[1]?.toLowerCase() === name);
    const value = tag && /\bcontent=(["'])(.*?)\1/i.exec(tag)?.[2];
    if (value) return decodeEntities(value).trim();
  }
  return undefined;
}

function linkedOrigins(item: RawResearchItem, html: string, archivedOrigins: Map<string, OriginTarget> = new Map()): OriginTarget[] {
  const resolve = (raw: string) => {
    const url = publicHttps(raw, item.url);
    return url ? originTarget(url.href) ?? archivedOrigins.get(sourceLinkKey(url.href) ?? '') : undefined;
  };
  const candidates = new Map<string, { target: OriginTarget; score: number }>();
  const paragraphs = [...articleBody(html).matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].slice(0, 80);
  const correction = WITHDRAWAL.test(item.title);
  function collect(target: OriginTarget, context: string, label: string, rank: number) {
    if (!(CLAIM.test(context) && ANCHOR.test(label)) || BACKGROUND.test(context) ||
      /\b(?:19\d\d|20\d\d)\s+(?:paper|study|proof)\b/i.test(label)) return;
    // A correction headline prefers the official change log linked from the
    // report's withdrawal passage over the older release announcement.
    const log = /\/(?:history|changelog)[\w.-]*\.md(?:#|$)/i.test(target.url);
    const score = (correction && log && WITHDRAWAL.test(context) ? 30 : 0) +
      (/\b(?:official|original)\b/i.test(label) ? 5 : 0) + Math.max(0, 10 - rank);
    const previous = candidates.get(target.fetchUrl);
    if (!previous || score > previous.score) candidates.set(target.fetchUrl, { target, score });
  }
  for (const [index, paragraph] of paragraphs.entries()) {
    const context = plain(paragraph[1]);
    for (const [, , href, label] of paragraph[1].matchAll(/<a\b[^>]*\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi)) {
      const target = resolve(decodeEntities(href));
      if (target) collect(target, context, plain(label), index);
    }
  }
  // Feed-only URLs may include an article's reference list; an explicit URL
  // in the feed's claim is stronger than an unlabeled list of outgoing links.
  for (const raw of item.referenceUrls ?? []) {
    const target = resolve(raw);
    const clause = item.abstract?.split(/(?<=[.!?])\s+/).find((sentence) => sentence.includes(raw));
    if (target && clause) collect(target, clause, clause, 10);
  }
  const ranked = [...candidates.values()].sort((a, b) => b.score - a.score);
  // A small difference in paragraph position is insufficient to break a tie.
  if (ranked[1] && ranked[0].score - ranked[1].score < 3) return [];
  return ranked.slice(0, 1).map(({ target }) => target);
}

function dateOf(value: string | undefined): string | undefined {
  const normalized = value?.replace(/\//g, "-");
  return normalized && /^\d{4}-\d{2}-\d{2}/.test(normalized) ? normalized.slice(0, 10) : undefined;
}

interface ConfirmedOrigin { source: Source; item?: RawResearchItem }

async function verifyOrigin(target: OriginTarget, fetchPage: typeof sourceFetch): Promise<ConfirmedOrigin | undefined> {
  const text = await readPage(target.fetchUrl, (url) => {
    if (url === target.fetchUrl) return true;
    return originalSourceKey(url) === originalSourceKey(target.url);
  }, fetchPage);
  if (!text) return undefined;
  let title: string | undefined;
  let abstract: string | undefined;
  let publishedAt: string | undefined;
  if (target.sourceType === "conference") {
    try {
      const work = JSON.parse(text).message;
      if (typeof work?.DOI !== "string" || `https://doi.org/${work.DOI}`.toLowerCase() !== target.url.toLowerCase() ||
        !["journal-article", "posted-content", "proceedings-article"].includes(work.type)) return undefined;
      title = typeof work.title?.[0] === "string" ? plain(work.title[0]) : undefined;
      abstract = typeof work.abstract === "string" ? plain(work.abstract) : undefined;
      const [y, m, d] = work.published?.["date-parts"]?.[0] ?? [];
      if (Number.isInteger(y) && Number.isInteger(m) && Number.isInteger(d)) {
        publishedAt = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      }
    } catch { return undefined; }
  } else {
    title = meta(text, ["citation_title", "og:title"]) ?? plain(/<title\b[^>]*>([\s\S]+?)<\/title>/i.exec(text)?.[1] ?? "");
    const arxivAbstract = /<blockquote\b[^>]*class=["'][^"']*\babstract\b[^"']*["'][^>]*>([\s\S]+?)<\/blockquote>/i.exec(text)?.[1];
    abstract = arxivAbstract ? plain(arxivAbstract).replace(/^Abstract:\s*/i, "") : meta(text, ["description", "og:description"]);
    publishedAt = dateOf(meta(text, ["article:published_time", "citation_publication_date", "citation_date"]));
    if (target.sourceType === "arxiv" && !meta(text, ["citation_arxiv_id", "citation_title"])) return undefined;
    if (target.sourceType === "news" && !abstract) return undefined;
  }
  if (!title || /^(?:(?:github|arxiv\.org|openai|anthropic)|page not found|access denied|just a moment)$/i.test(title)) return undefined;
  const source: Source = { url: target.url, title, tier: target.tier, publishedAt };
  const item: RawResearchItem | undefined = target.archiveItem && publishedAt && abstract ? {
    id: `original:${target.url}`, title, abstract, publishedAt, url: target.url,
    source: new URL(target.url).hostname, sourceTier: target.tier, sourceType: target.sourceType,
  } : undefined;
  return { source, item };
}

/** Fetch and trace only media entries; verified first-party artifacts use the
 * existing pipeline. The report keeps its URL and its media evidence tier. */
export async function traceNewsItems(items: RawResearchItem[], existing: Iterable<ResearchEvent>, fetchPage = sourceFetch): Promise<RawResearchItem[]> {
  const supported = (item: RawResearchItem) => Boolean(item.url && publicHttps(item.url));
  if (!items.some((item) => item.sourceTier === "S3" && supported(item))) return items;
  const records = [...existing];
  const archivedOrigins = new Map<string, OriginTarget>();
  for (const record of records) {
    if (record.sourceTier === 'S3' || (eventLinkOf(record)?.kind ?? 'initial') !== 'initial') continue;
    for (const url of primaryArtifactUrls(record)) {
      const key = sourceLinkKey(url);
      if (key && publicHttps(url)) archivedOrigins.set(key, { url, fetchUrl: url, tier: record.sourceTier ?? 'S1', sourceType: record.sourceType, archiveItem: false });
    }
  }
  const archived = new Set(records.flatMap((event) => [event.paperUrl, event.sourceUrl].map(originalSourceKey)));
  const storedReports = new Map(records.filter((event) => event.originalSource).map((event) => [event.sourceUrl, event.originalSource]));
  const output: RawResearchItem[] = [];
  const verified = new Map<string, ConfirmedOrigin | undefined>();
  for (const item of items) {
    if (item.sourceTier !== "S3" || !item.url || !supported(item)) {
      output.push(item);
      continue;
    }
    const document = await readPage(item.url, (url) => Boolean(publicHttps(url)), fetchPage);
    // These are already registered academic publishers, not syndicated news.
    // A fetched first-person post is the original source of its commentary;
    // it need not cite another artifact merely to be admitted as a viewpoint.
    const academicPublisher = new Map([
      ['terence-tao-blog', 'terrytao.wordpress.com'], ['timothy-gowers-blog', 'gowers.wordpress.com'],
      ['gil-kalai-blog', 'gilkalai.wordpress.com'], ['scott-aaronson-blog', 'scottaaronson.blog'],
    ]).get(item.source);
    const body = document && articleBody(document);
    const text = body ? plain(body) : '';
    if (academicPublisher && item.sourceId === 'event-news-search' &&
      new URL(item.url).hostname === academicPublisher && text.length >= 160) {
      output.push({ ...item, sourceType: 'blog', sourceTier: 'S2', eventType: 'People',
        allowNonAI4Math: false, abstract: text.slice(0, 20000),
        referenceUrls: [...new Set([...(item.referenceUrls ?? []), ...(articleReferenceUrls(body!, item.url) ?? [])])] });
      continue;
    }
    const [target] = linkedOrigins(item, document ?? "", archivedOrigins);
    if (target && !verified.has(target.url)) {
      verified.set(target.url, await verifyOrigin(target, fetchPage));
    }
    const origin = target && verified.get(target.url);
    const previous = storedReports.get(item.url);
    const source = origin?.source ?? ((!document || target?.url === previous?.url) ? previous : undefined);
    if (!source) {
      output.push(item);
      continue;
    }
    const key = originalSourceKey(source.url);
    if (origin?.item && !archived.has(key)) {
      output.push(origin.item);
      archived.add(key);
    }
    // A short headline or excerpt can omit the technical vocabulary even
    // when the article links directly to an archived research artifact.
    const subject = records.find((event) => event.sourceTier !== 'S3' &&
      primaryArtifactUrls(event).some((url) => originalSourceKey(url) === key));
    output.push({ ...item, originalSource: source,
      ...(subject && { researchArea: subject.researchArea, eventType: subject.eventType ?? 'Research', allowNonAI4Math: true }),
      referenceUrls: [...new Set([...(item.referenceUrls ?? []), source.url])] });
  }
  return output;
}

export async function readNewsArticle(url: string, fetchPage = sourceFetch): Promise<RawResearchItem> {
  const document = await readPage(url, isNewsArticleUrl, fetchPage);
  if (!document) throw new Error(`Could not fetch media article: ${url}`);
  const title = meta(document, ["og:title", "citation_title"]) ?? plain(/<title\b[^>]*>([\s\S]+?)<\/title>/i.exec(document)?.[1] ?? "");
  const publishedAt = dateOf(meta(document, ["article:published_time", "citation_publication_date"]));
  if (!title || !publishedAt) throw new Error(`Missing title or publication date for ${url}`);
  const excerpt = [...articleBody(document).matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .slice(0, 4).map((paragraph) => plain(paragraph[1])).join(" ").slice(0, 1600);
  return { id: `media:${url}`, url, title, abstract: excerpt || meta(document, ["description", "og:description"]),
    publishedAt, source: new URL(url).hostname, sourceType: "news", sourceTier: "S3" };
}
