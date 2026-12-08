import { describe, expect, it, vi } from "vitest";
import { events } from "@/data/seed/events";
import { displayedSource } from "@/lib/sourceLink";
import { isEventRecord } from "@/lib/event-id";
import { buildTrackedEvents, eventIdOf, linkIncomingEvents, updatesOf } from "@/lib/tracking";
import type { RawResearchItem, ResearchEvent } from "@/types";
import { readNewsArticle, traceNewsItems } from "./newsTrace";

const reportUrl = "https://retractionwatch.com/2026/10/08/example/";
const history = "https://github.com/openai/math/blob/main/history.md";
const announcement = "https://openai.com/index/sharing-ai-progress-in-mathematics/";
const paper = "https://arxiv.org/abs/2610.12345";
const correction = events.find(({ slug }) => slug === "openai-math-first-corrections-722-to-719")!;

function newsPage(title: string, body: string) {
  return `<meta property="og:title" content="${title}"><meta property="article:published_time" content="2026-10-08T18:00:00Z"><article>${body}</article>`;
}

function fetchFixture(pages: Record<string, string | Response>) {
  return vi.fn(async (url: string) => {
    const data = pages[url];
    return data instanceof Response ? data : data !== undefined ? new Response(data) : new Response(null, { status: 404 });
  });
}

function reportEvent(item: RawResearchItem): ResearchEvent {
  return {
    id: "fixture-media", slug: "fixture-media", title: item.title, summary: item.abstract ?? "", significance: "",
    date: item.publishedAt!, sourceType: "news", sourceTier: "S3", sourceUrl: item.url!, originalSource: item.originalSource,
    authors: [], relatedWorks: [], createdAt: "2026-10-08T00:00:00Z", updatedAt: "2026-10-08T00:00:00Z",
  };
}

describe("news provenance", () => {
  it('traces a custom Chinese RSS report through its original paper', async () => {
    const url = 'https://www.ithome.com/0/999/123.htm';
    const root: ResearchEvent = {...correction, id:'chinese-root', slug:'chinese-root', sourceUrl:paper, paperUrl:paper,
      githubUrl:undefined, sourceTier:'S0', sourceType:'arxiv', date:'2026-10-01', tracking:undefined};
    const fetch = fetchFixture({
      [url]: newsPage('模型发布数学证明', `<p>研究团队发布了<a href="${paper}">原始论文</a>，给出新的数学证明。</p>`),
      [paper]: '<meta name="citation_title" content="Lean proof search with language models">',
    });
    const [traced] = await traceNewsItems([{id:'custom-cn', title:'模型发布数学证明', url, sourceId:'ithome-ai-math',
      source:'IT之家', sourceType:'news', sourceTier:'S3', publishedAt:'2026-10-08'}], [root], fetch);
    expect(fetch).toHaveBeenCalledWith(url, expect.anything());
    expect(traced.originalSource).toMatchObject({url:paper,tier:'S0'});
    const [linked] = await linkIncomingEvents([reportEvent(traced)], [root]);
    expect(linked.tracking).toMatchObject({kind:'report',eventId:eventIdOf(root)});
  });

  it('holds untraced custom reports even if they carry a previous automatic standalone link', async () => {
    const raw: RawResearchItem = {id:'untraced-cn', title:'初中数学公式证明', source:'掘金', sourceId:'juejin-ai-math',
      url:'https://juejin.cn/post/123456789', sourceTier:'S3', publishedAt:'2026-10-08'};
    const incoming = {...reportEvent(raw), tracking:{eventId:'old-link',kind:'initial' as const,relation:'independent' as const,matchedBy:'seed' as const}};
    const defer = vi.fn();
    expect(await linkIncomingEvents([incoming], [], {defer})).toEqual([]);
    expect(defer).toHaveBeenCalledWith(incoming, expect.objectContaining({reason:expect.stringContaining('verified original')}));
    expect(await linkIncomingEvents([incoming], [])).toEqual([]);
  });
  it('links a first-party academic reaction to its cited result without claiming independent verification', async () => {
    const root={...correction,id:'claim-root',slug:'claim-root',date:'2026-10-06',sourceType:'news' as const,
      sourceUrl:'https://research.example/claim.pdf',sourceTier:'S1' as const,paperUrl:undefined,githubUrl:undefined,tracking:undefined};
    const reaction:ResearchEvent={...root,id:'academic-reaction',slug:'academic-reaction',date:'2026-10-08',
      title:'A surprising claim',summary:'The authors announced a claimed proof. I have not verified the proof myself.',
      sourceType:'blog',sourceTier:'S2',sourceUrl:'https://academic.example/reaction',relatedWorks:[]};
    const coverage={...root,id:'coverage-context',slug:'coverage-context',sourceTier:'S3' as const,sourceUrl:'https://press.example/story'};
    const [linked]=await linkIncomingEvents([reaction],[root,coverage],{materials:new Map([[reaction.slug,{
      id:'reaction',source:'Academic author',title:reaction.title,abstract:reaction.summary,url:reaction.sourceUrl,
      sourceType:'blog',sourceTier:'S2',referenceUrls:[root.sourceUrl,coverage.sourceUrl],
    }]])});
    expect(linked.tracking).toMatchObject({kind:'initial',relation:'related-event',relatedTo:{eventId:eventIdOf(root)}});
    expect(linked.tracking?.kind).not.toBe('verification');
  });
  it('recognizes a registered academic author’s own post without inventing another original artifact', async () => {
    const url = 'https://gowers.wordpress.com/2026/11/01/ai-mathematics/';
    const fetch = fetchFixture({ [url]: `<title>On AI mathematics</title><div class="entry"><p>${'I discuss using language models to discover mathematical proofs. '.repeat(6)}</p><div><a href="${paper}">Background paper</a></div></div><div id="comments"><a href="https://example.org/reader">Reader</a></div>` });
    const [item] = await traceNewsItems([{ id: 'author-post', url, title: 'On AI mathematics', source: 'timothy-gowers-blog',
      sourceId: 'event-news-search', sourceTier: 'S3', sourceType: 'news' }], [], fetch);
    expect(item).toMatchObject({ sourceType: 'blog', sourceTier: 'S2', eventType: 'People', allowNonAI4Math: false });
    expect(item.originalSource).toBeUndefined();
    expect(item.referenceUrls).toContain(paper);
    expect(item.referenceUrls).not.toContain('https://example.org/reader');
  });

  it('does not promote a named publisher when the URL is on another host', async () => {
    const url = 'https://unrelated.example/essay';
    const fetch = fetchFixture({ [url]: `<div class="entry"><p>${'An unrelated article. '.repeat(20)}</p></div>` });
    const [item] = await traceNewsItems([{ id: 'spoof', url, title: 'Essay', source: 'timothy-gowers-blog',
      sourceId: 'event-news-search', sourceTier: 'S3' }], [], fetch);
    expect(item.sourceTier).toBe('S3');
  });
  it('traces a discovered report to an archived non-paper institutional event outside the lab allowlist', async () => {
    const origin = 'https://institute.example/official-statement';
    const url = 'https://independent-press.example/institute-statement';
    const root: ResearchEvent = { ...correction, id: 'policy-heldout', slug: 'policy-heldout', tracking: undefined,
      title: 'Institutional statement on mathematical research', eventType: 'PolicyCommunity', sourceType: 'policy', sourceTier: 'S4', sourceUrl: origin,
      paperUrl: undefined, githubUrl: undefined, sources: [], date: '2026-10-06' };
    const fetch = fetchFixture({
      [url]: newsPage('Institute issues research policy', `<p>The institute published an <a href="${origin}">official statement</a> about mathematical research.</p>`),
      [origin]: '<title>Institutional statement on mathematical research</title><article>Official research policy.</article>',
    });
    const [item] = await traceNewsItems([{ id: 'policy-report', title: 'Institute issues research policy', url, sourceId: 'event-news-search',
      source: 'Independent press', sourceType: 'news', sourceTier: 'S3', publishedAt: '2026-10-08' }], [root], fetch);
    expect(item.originalSource).toMatchObject({ url: origin, tier: 'S4' });
    expect(item).toMatchObject({ eventType: 'PolicyCommunity', allowNonAI4Math: true });
    const [linked] = await linkIncomingEvents([reportEvent(item)], [root]);
    expect(linked.tracking).toMatchObject({ eventId: eventIdOf(root), kind: 'report' });
  });
  it("prefers the withdrawal log to the launch announcement and stores a supplementary source", async () => {
    const fetch = fetchFixture({
      [reportUrl]: newsPage("OpenAI withdraws three Lean manuscripts", `
        <p>The lab had <a href="${announcement}">announced the release</a> of AI maths papers.</p>
        <p>OpenAI <a href="${history}">announced the withdrawal</a> of three papers.</p>`),
      [history]: "<title>math/history.md · openai/math</title>",
    });
    const report = await readNewsArticle(reportUrl, fetch);
    const traced = await traceNewsItems([report], [correction], fetch);
    expect(traced).toHaveLength(1);
    expect(traced[0]).toMatchObject({ url: reportUrl, sourceTier: "S3", originalSource: { url: history, tier: "S0" } });
    expect(fetch).not.toHaveBeenCalledWith(announcement, expect.anything());

    const [linked] = await linkIncomingEvents([reportEvent(traced[0])], [correction]);
    expect(linked.tracking).toMatchObject({ kind: "report", eventId: eventIdOf(correction), matchedToSlug: correction.slug });
    expect(displayedSource(linked)).toEqual({ url: history, kind: "original" });
    expect(isEventRecord(linked)).toBe(false);
    expect(updatesOf(buildTrackedEvents([correction, linked])[0])).toHaveLength(1);
  });

  it("passes a newly discovered paper into ingestion ahead of the media report", async () => {
    const fetch = fetchFixture({
      [reportUrl]: newsPage("New Lean theorem-proving result",
        `<p>The authors released <a href="https://arxiv.org/pdf/2610.12345">the original paper</a> on Lean proofs.</p>`),
      [paper]: `<meta name="citation_title" content="Neural search for formal proofs">
        <meta name="citation_date" content="2026/10/06"><blockquote class="abstract">Abstract: We study Lean proof search.</blockquote>`,
    });
    const [origin, report] = await traceNewsItems([await readNewsArticle(reportUrl, fetch)], [], fetch);
    expect(origin).toMatchObject({ url: paper, sourceType: "arxiv", sourceTier: "S0", publishedAt: "2026-10-06", abstract: "We study Lean proof search." });
    expect(report).toMatchObject({ url: reportUrl, sourceTier: "S3", originalSource: { url: paper } });
  });

  it("leaves comparable primary candidates unresolved and labels the article as coverage", async () => {
    const second = "https://arxiv.org/abs/2610.12346";
    const fetch = fetchFixture({ [reportUrl]: newsPage("Two teams publish new proofs", `
      <p>One team published <a href="${paper}">a paper</a> with new results.</p>
      <p>The other published <a href="${second}">a paper</a> with similar results.</p>`) });
    const article = await readNewsArticle(reportUrl, fetch);
    const [traced] = await traceNewsItems([article], [], fetch);
    expect(traced).toEqual(article);
    expect(displayedSource(reportEvent(traced))).toEqual({ url: reportUrl, kind: "report" });
    expect(fetch.mock.calls.every(([url]) => url === reportUrl)).toBe(true);
  });

  it("keeps analysis as a related event and defers unmatched reports", async () => {
    const event = reportEvent({ title: "Analysis of the OpenAI Math withdrawals", id: "report", source: "fixture",
      url: reportUrl, publishedAt: "2026-10-08", originalSource: { url: history, tier: "S0" } });
    const [analysis] = await linkIncomingEvents([event], [correction]);
    expect(analysis.tracking).toMatchObject({ kind: "initial", relation: "related-event", relatedTo: { eventId: eventIdOf(correction) } });
    const defer = vi.fn();
    expect(await linkIncomingEvents([event], [], { defer })).toEqual([]);
    expect(defer).toHaveBeenCalledWith(event, expect.objectContaining({ reason: expect.stringContaining("no matching archived event") }));
  });

  it("leaves an original unassigned when its verification redirects to an unrelated host", async () => {
    const fetch = fetchFixture({
      [reportUrl]: newsPage("A new AI proof was published", `<p>Researchers released <a href="${paper}">the paper</a>.</p>`),
      [paper]: new Response(null, { status: 302, headers: { location: "https://unrelated.example" } }),
    });
    const [traced] = await traceNewsItems([await readNewsArticle(reportUrl, fetch)], [], fetch);
    expect(traced.originalSource).toBeUndefined();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([reportUrl, reportUrl, paper]);
  });
});
