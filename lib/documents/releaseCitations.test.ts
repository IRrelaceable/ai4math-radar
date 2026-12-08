import { expect, it } from 'vitest';
import { SeedStore } from '@/lib/db/seedStore';
import { parsePaperHtml } from './reader';
import { findCandidates, linkIncomingEvents, recordForMatching } from '@/lib/tracking';
import { eventIdOf } from '@/lib/event-id';
import type { RawResearchItem } from '@/types';

// Short body excerpts and exact citation targets verified against v1 originals.
// No curated link, historical slug or inferred URL is supplied to the matcher.
const cases = [
  {id: '2610.16555', context: 'The proposed solution to Problem 8 is part of OpenAI’s major release of mathematical results in October 2026',
    cited: 'https://github.com/openai/math/blob/main/preprints/Elementary-Positivity-of-Chromatic-Quasisymmetric-Functions-September-24-2026/paper.pdf'},
  {id: '2610.25357', context: 'The main AI-written corpus of mathematics we will use for comparison is OpenAI’s openai/math library',
    cited: 'https://github.com/openai/math'},
  {id: '2610.30808', context: 'Theorem 3.1 and Sections 3.1.1–3.1.7 build on OpenAI’s work on boundedness and persistence of weakly reversible mass-action systems',
    cited: 'https://github.com/openai/math/tree/1581d4cbdd69a0faf34b2089614fe2a814316a6a'},
  {id: '2611.08412', context: 'The AI cohort comprises 722 mathematical manuscripts released by OpenAI and produced by its internal model with minimal human involvement',
    cited: 'https://github.com/openai/math/tree/adc7f12'},
];

it.each(cases)('recovers the related-event edge for $id from body citations, preserving its separate identity', async ({id, context, cited}) => {
  const all = await new SeedStore().listEvents();
  const record = all.find(e => e.sourceUrl.includes(id))!;
  const incoming = {...record, slug: `unreviewed-${id}`, tracking: undefined, reading: undefined, relatedWorks: []};
  const pool = all.filter(e => e.slug !== record.slug && e.date <= record.date);
  const url = `https://arxiv.org/html/${id}v1`;
  const parsed = parsePaperHtml(`<article><h2>Introduction</h2><p>${context} <a href="#ref-source">[source]</a>.</p>
    <h2>References</h2><li id="ref-source"><a href="${cited}">Cited original work</a></li></article>`, url);
  const material: RawResearchItem = {id: record.id, title: record.title, abstract: record.summary, source: 'arXiv',
    sourceType: 'arxiv', url: record.sourceUrl, referenceUrls: parsed.citations.map(c => c.url),
    reading: {status: 'read', format: 'html', url, capturedAt: '2026-12-08T00:00:00.000Z',
      totalCharacters: parsed.text.length, capturedCharacters: parsed.text.length, scope: 'selected-sections',
      truncated: false, sections: parsed.sections, selectedText: parsed.text, citations: parsed.citations}};
  const candidates = findCandidates(recordForMatching(incoming, material), pool);
  expect(candidates[0] && eventIdOf(candidates[0].event)).toBe('event-evt-openai-math-release');
  const held: unknown[] = [];
  const [linked] = await linkIncomingEvents([incoming], pool, {
    materials: new Map([[incoming.slug, material]]), defer(_, review) {held.push(review);},
  });
  expect(held).toEqual([]);
  expect(linked.id).toBe(record.id);
  expect(linked.tracking).toMatchObject({kind: 'initial', relation: 'related-event',
    relatedTo: {eventId: 'event-evt-openai-math-release'}, evidence: {citedUrl: cited}});
  expect(linked.tracking?.eventId).not.toBe('event-evt-openai-math-release');
});
