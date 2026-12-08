import { describe, expect, it } from "vitest";
import { mergeEvents } from "./seedStore";
import type { ResearchEvent } from "@/types";

function makeEvent(overrides: Partial<ResearchEvent>): ResearchEvent {
  return {
    id: "evt-test",
    title: "Test",
    slug: "test",
    summary: "s",
    significance: "sig",
    date: "2026-01-01",
    eventType: "Research",
    sourceType: "news",
    sourceUrl: "https://example.com/story",
    authors: [],
    relatedWorks: [],
    provenance: "automated",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("mergeEvents", () => {
  it('preserves separate curated milestones sharing one history page and suppresses feed copies', () => {
    const start = makeEvent({id:'coq-start',slug:'coq-start',provenance:undefined,date:'1984-01-01',sourceUrl:'https://example.org/history.html'});
    const adoption = makeEvent({id:'coq-cic',slug:'coq-cic',provenance:'curated',date:'1989-01-01',sourceUrl:start.sourceUrl});
    const feed = makeEvent({id:'feed',slug:'feed-history',sourceUrl:start.sourceUrl,updatedAt:'2026-12-08'});
    for (const seed of [[start,adoption],[adoption,start]]) {
      expect(mergeEvents(seed,[feed]).map(e=>e.slug).sort()).toEqual(['coq-cic','coq-start']);
    }
  });

  it('deduplicates a reviewed alias of the same paper and timeline step while retaining the seed URL',()=>{
    const seed=makeEvent({id:'reviewed-audit',slug:'reviewed-audit',provenance:'curated',
      tracking:{eventId:'event-original',kind:'verification',relation:'same-event',matchedBy:'curated'}});
    const alias={...seed,id:'audit-alias',slug:'audit-alias',updatedAt:'2026-12-08'};
    expect(mergeEvents([seed],[alias])).toEqual([seed]);
  });

  it('retains a reading of the exact curated record but never copies one from a changed headline', () => {
    const curated = makeEvent({provenance:undefined});
    const reading: NonNullable<ResearchEvent['reading']> = {status:'read',format:'html',url:curated.sourceUrl,
      capturedAt:'2026-12-08T00:00:00Z',totalCharacters:200,capturedCharacters:200,scope:'selected-sections',
      truncated:false,sections:[],citations:[],selectedText:'',fingerprint:'captured'};
    expect(mergeEvents([curated],[{...curated,reading}])[0].reading).toEqual(reading);
    expect(mergeEvents([curated],[{...curated,provenance:'automated',title:'Different report',reading}])[0].reading).toBeUndefined();
  });
  it("keeps one card when the same article arrives from two sources", () => {
    const curated = makeEvent({
      id: "curated",
      slug: "simons-15m",
      provenance: "curated",
      sourceUrl: "https://www.simonsfoundation.org/news/story/",
    });
    const automated = makeEvent({
      id: "feed",
      slug: "simons-15m-feed-suffix",
      provenance: "automated",
      sourceUrl: "https://www.simonsfoundation.org/news/story",
    });

    const merged = mergeEvents([curated], [automated]);
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe("curated");
  });

  it("prefers a seed record without provenance over a newer automated copy", () => {
    const seed = makeEvent({
      id: "seed",
      slug: "simons-15m",
      provenance: undefined,
      sourceUrl: "https://www.simonsfoundation.org/news/story/",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const automated = makeEvent({
      id: "feed",
      slug: "simons-15m-feed-suffix",
      provenance: "automated",
      sourceUrl: "https://www.simonsfoundation.org/news/story",
      updatedAt: "2026-02-01T00:00:00.000Z",
    });

    const merged = mergeEvents([seed], [automated]);
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe("seed");
  });

  it('protects curated identity, prose, date and artifact roles for the same slug', () => {
    const curated = makeEvent({id: 'reviewed', provenance: undefined, title: 'Reviewed release', date: '2026-09-08',
      sourceType: 'blog', githubUrl: 'https://github.com/lab/proof',
      sources: [{url: 'https://github.com/lab/proof', tier: 'S0', role: 'original-artifact'}]});
    const incoming = makeEvent({id: 'feed', title: 'Changed headline', date: '2026-12-02', githubUrl: undefined,
      translations: {zh: {title: '新页面标题', summary: '新页面的摘要。'}},
      sources: [{url: 'https://github.com/lab/proof', tier: 'S1'}], updatedAt: '2026-12-08'});
    const [merged] = mergeEvents([curated], [incoming]);
    expect(merged).toMatchObject({id: 'reviewed', title: 'Reviewed release', date: '2026-09-08', sourceType: 'blog',
      githubUrl: 'https://github.com/lab/proof', sources: [{tier: 'S0', role: 'original-artifact'}]});
    expect(merged.translations).toBeUndefined();
  });

  it('does not attach an unrelated source merely because it reused a curated slug', () => {
    const curated = makeEvent({provenance: 'curated'});
    const incoming = makeEvent({sourceUrl: 'https://unrelated.example/article', sources: [{url: 'https://unrelated.example/article', tier: 'S1'}]});
    expect(mergeEvents([curated], [incoming])).toEqual([curated]);
  });

  it('allows an explicit newer human-reviewed correction', () => {
    const curated = makeEvent({provenance: 'curated'});
    const corrected = makeEvent({provenance: 'curated', title: 'Reviewed correction', updatedAt: '2026-12-08'});
    expect(mergeEvents([curated], [corrected])[0].title).toBe('Reviewed correction');
  });

  it("does not merge distinct events that share a homepage URL", () => {
    const a = makeEvent({ id: "a", slug: "a", sourceUrl: "https://example.org/" });
    const b = makeEvent({ id: "b", slug: "b", sourceUrl: "https://example.org/" });

    expect(mergeEvents([a, b], [])).toHaveLength(2);
  });

  it("newer automated content replaces an older copy of the same story", () => {
    const older = makeEvent({ id: "older", slug: "older", updatedAt: "2026-01-01T00:00:00.000Z" });
    const newer = makeEvent({ id: "newer", slug: "newer", updatedAt: "2026-02-01T00:00:00.000Z" });

    const merged = mergeEvents([older], [newer]);
    expect(merged.map((event) => event.id)).toEqual(["newer"]);
  });
});
