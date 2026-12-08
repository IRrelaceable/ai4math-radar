import { expect, it, vi } from 'vitest';
import { createRssSource } from './rss';
import { readArxivResponseEvidence } from './eventResponses';
import { events } from '@/data/seed/events';
import { linkIncomingEvents } from '@/lib/tracking';
import { pdfEvidence } from './evidence';
import type { ResearchEvent } from '@/types';
import { createArxivSource } from './arxiv';

const feed = (url: string, date: string) => `<rss><channel><item><title>AI mathematical proofs</title><link>${url}</link><pubDate>${date}</pubDate><description>AI mathematical proofs</description></item></channel></rss>`;

it('catches up a WordPress article absent from the feed and deduplicates overlapping posts', async () => {
  const latest = 'https://fixture.wordpress.com/new';
  const older = 'https://fixture.wordpress.com/old';
  const fetchFn = vi.fn(async (input: string | URL | Request) => String(input).includes('public-api.wordpress.com')
    ? Response.json({ posts: [
      { URL: latest, title: 'AI mathematical proofs', date: '2026-11-24', content: '<p>latest</p>' },
      { URL: older, title: 'AI mathematical proofs', date: '2026-10-07', content: '<p>Historical response <a href="https://github.com/lab/artifact">artifact</a></p>' },
    ] }) : new Response(feed(latest, '2026-11-24')));
  const source = createRssSource({ id: 'fixture', label: 'fixture', feedUrl: 'https://fixture.wordpress.com/feed/', historyPages: 8, fetchFn });
  const items = await source.fetchRecent({ since: '2026-10-06', limit: 100 });
  expect(items.map(({ url }) => url)).toEqual([latest, older]);
  expect(items[1].referenceUrls).toEqual(['https://github.com/lab/artifact']);
  expect(items[1].publishedAt).toBe('2026-10-07');
  fetchFn.mockImplementation(async () => new Response(feed(latest, '2026-11-24')));
  await expect(source.fetchRecent({ since: '2026-10-06' })).rejects.toThrow();
});

it('hydrates an official RSS teaser from article content, excluding navigation references', async () => {
  const source = createRssSource({ id: 'publisher', label: 'publisher', feedUrl: 'https://publisher.example/feed', hydrateArticles: true,
    fetchFn: async (input) => new Response(String(input).endsWith('/feed')
      ? feed('https://publisher.example/post', '2026-11-23')
      : '<nav><a href="https://unrelated.example">Navigation</a></nav><article>We corrected the previous result. <a href="https://github.com/lab/project">Original artifact</a></article>'),
  });
  const [item] = await source.fetchRecent();
  expect(item.abstract).toContain('We corrected');
  expect(item.referenceUrls).toEqual(['https://github.com/lab/project']);
});

it('defers a throttled arXiv source before a Retry-After that exceeds its run budget', async () => {
  const fetchFn = vi.fn(async () => new Response('', { status: 429, headers: { 'retry-after': '600' } }));
  const sleepFn = vi.fn(async () => {});
  const source = createArxivSource({ fetchFn, sleepFn, retryBudgetMs: 1000 });
  await expect(source.fetchRecent()).rejects.toThrow('retry budget exhausted');
  expect(fetchFn).toHaveBeenCalledTimes(1);
  expect(sleepFn).not.toHaveBeenCalled();
});

function plainPdf(text: string) {
  const stream = `BT /F1 10 Tf 10 100 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 900 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return pdf;
}

it('reads a real PDF when HTML is missing, retains its citation and never upgrades a citation to verification', async () => {
  const root = events.find(({ slug }) => slug === 'openai-math-manuscript-collection-release')!;
  const raw = await readArxivResponseEvidence({ id: 'pdf-fixture', title: 'A new combinatorial construction',
    abstract: 'We introduce a new mathematical construction.', source: 'arXiv', sourceType: 'arxiv',
    url: 'https://arxiv.org/abs/2611.99991', publishedAt: '2026-11-24',
  }, [root], async (url) => String(url).includes('/html/') ? new Response(null, { status: 404 })
    : new Response(plainPdf('OpenAI Math Release preprint OAI:Example-Manuscript, 2026a.')));
  expect(raw.abstract).toContain('OpenAI Math Release preprint');
  const incoming: ResearchEvent = { ...root, id: raw.id, slug: raw.id, tracking: undefined,
    title: raw.title, summary: raw.abstract!, date: raw.publishedAt!, sourceType: 'arxiv',
    sourceUrl: raw.url!, paperUrl: raw.url!, githubUrl: undefined, relatedWorks: [], entities: undefined };
  const [linked] = await linkIncomingEvents([incoming], [root], { materials: new Map([[raw.id, raw]]) });
  expect(linked.tracking).toMatchObject({ kind: 'initial', relation: 'related-event', relatedTo: { eventId: 'event-evt-openai-math-release' } });
  expect(raw.referenceUrls).toEqual([]);
  await expect(pdfEvidence(new Response('', { headers: { 'content-length': String(13 * 1024 * 1024) } }))).rejects.toThrow('size budget');
});
