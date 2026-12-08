import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createDocumentReader, materialText, parsePaperHtml, readCachedDocument } from './reader';
import { runPipeline } from '@/agents/researchTracker/tracker';
import { linkIncomingEvents } from '@/lib/tracking';
import { events } from '@/data/seed/events';
import type { RawResearchItem, ResearchEvent } from '@/types';
import { bindDeclaredRelease } from './releases';
afterEach(() => vi.unstubAllEnvs());
const dir = () => { const base = path.resolve('.cache/test-documents'); fs.mkdirSync(base, { recursive: true }); return fs.mkdtempSync(path.join(base, 'reading-')); };
const originalUrl = 'https://arxiv.org/abs/2601.54321';
const source: RawResearchItem = { id: 'body-reading', title: 'Helios: Formal theorem proving with language models',
  abstract: 'We study formal theorem proving with large language models.', url: 'https://arxiv.org/abs/2611.54321v1', source: 'arXiv' };
const html = (result: string) => `<article><h2>Introduction</h2><p>${'We introduce a theorem prover using language models. '.repeat(10)}</p>
  <p>We independently audit the mathematical claims in <a href="#bib-helios">the original study</a> and found a mismatch in Lemma 4.</p>
  <h2>Results</h2><p>${result}</p><h2>Limitations</h2><p>Only three problems were checked. This does not verify the entire corpus.</p>
  <h2>References</h2><ul><li id="bib-helios">The original study. <a href="${originalUrl}">arXiv paper</a>.</li></ul></article>`;

it('retains the abstract, resolves in-text citations, selects limitations and reuses the exact-version snapshot', async () => {
  const fetchFn = vi.fn(async () => new Response(html('The checked lemmas have an error.')));
  const directory = dir(); const read = createDocumentReader({ fetchFn, directory });
  const first = await read(source);
  expect(first.abstract).toBe(source.abstract);
  expect(first.reading).toMatchObject({ status: 'read', scope: 'selected-sections', format: 'html' });
  expect(first.reading?.citations).toContainEqual(expect.objectContaining({ url: originalUrl, context: expect.stringContaining('independently audit') }));
  expect(materialText(first)).toContain('Only three problems');
  expect(fs.readdirSync(directory)).toHaveLength(1);
  await createDocumentReader({ fetchFn, directory })(source);
  expect(fetchFn).toHaveBeenCalledTimes(1);
});

it('computes actual section differences and fetches the missing preceding version', async () => {
  const fetchFn = vi.fn(async (url: string) => new Response(html(url.endsWith('v2') ? 'Lemma 4 now requires an extra hypothesis.' : 'Lemma 4 has no extra hypothesis.')));
  const current = await createDocumentReader({ fetchFn, directory: dir() })({ ...source, url: source.url!.replace('v1', 'v2') });
  expect(fetchFn).toHaveBeenCalledTimes(2);
  expect(current.reading?.revision).toMatchObject({ previousVersion: 1, changedSections: ['Results'] });
  expect(current.reading?.revision?.added.join(' ')).toContain('extra hypothesis');
  expect(current.reading?.revision?.removed.join(' ')).toContain('no extra hypothesis');
});

it('rehydrates only a readable exact-version cache without downloading a paper', async () => {
  const directory = dir();
  expect(readCachedDocument(source, directory)).toBeUndefined();
  const read = createDocumentReader({directory, fetchFn: async () => new Response(html('We compare the measured proofs.'))});
  const captured = await read(source);
  const cached = readCachedDocument(source, directory)!;
  expect(cached.reading).toEqual(captured.reading);
  expect(cached.referenceUrls).toContain(originalUrl);
  expect(readCachedDocument({...source, url: source.url!.replace('v1', 'v2')}, directory)).toBeUndefined();
  const failedSource = {...source, url: source.url!.replace('v1', 'v3')};
  await createDocumentReader({directory, fetchFn: async () => new Response(null, {status: 503})})(failedSource);
  expect(readCachedDocument(failedSource, directory)).toBeUndefined();
});

it('stores an explicit failure and prevents the pipeline from publishing abstract-only paper content', async () => {
  vi.stubEnv('LLM_PROVIDER', 'mock');
  const readMaterial = createDocumentReader({ fetchFn: async () => new Response(null, { status: 503 }), directory: dir() });
  expect((await readMaterial(source)).reading).toMatchObject({ status: 'unavailable', scope: 'abstract-only' });
  const result = await runPipeline([source], [], { readMaterial });
  expect(result.accepted).toHaveLength(0);
  expect(result.processingFailed).toHaveLength(1);
  expect(result.fingerprints).toHaveLength(0);
});

it('uses body evidence to attach an untuned audit to a paper without a repository', async () => {
  vi.stubEnv('LLM_PROVIDER', 'mock');
  const root: ResearchEvent = { ...events[0], id: 'helios-heldout', slug: 'helios-heldout',
    title: 'Helios original research', summary: 'An AI theorem prover.', date: '2026-01-01',
    sourceType: 'arxiv', sourceUrl: originalUrl, paperUrl: originalUrl, githubUrl: undefined, tracking: undefined, relatedWorks: [] };
  const readMaterial = createDocumentReader({ fetchFn: async () => new Response(html('A mismatch is found in one formal claim.')), directory: dir() });
  const pipeline = await runPipeline([{ ...source, title: 'Independent audit of a mathematical proof system' }], [], { readMaterial });
  const [event] = await linkIncomingEvents(pipeline.accepted, [root], { materials: pipeline.sourceItems, defer: () => {} });
  expect(event?.tracking).toMatchObject({ relation: 'same-event', kind: 'verification', eventId: 'event-helios-heldout' });
  expect(event?.tracking?.evidence?.quote).toContain('independently audit');
});

it('does not turn a vague corpus audit into verification of a background bibliography citation', async () => {
  vi.stubEnv('LLM_PROVIDER', 'mock');
  const root: ResearchEvent = { ...events[0], id: 'background-paper', slug: 'background-paper', tracking: undefined,
    sourceType: 'arxiv', sourceUrl: originalUrl, paperUrl: originalUrl, githubUrl: undefined, date: '2026-01-01' };
  const readMaterial = createDocumentReader({ directory: dir(), fetchFn: async () => new Response(`<article>
    <h2>Introduction</h2><p>${'We study our own theorem-proving dataset with language models. '.repeat(5)}</p>
    <h2>References</h2><li><a href="${originalUrl}">An older method cited as background</a></li></article>`) });
  const pipeline = await runPipeline([{ ...source, abstract: 'We independently audit the corpus for proof discrepancies using language models.' }], [], { readMaterial });
  const [linked] = await linkIncomingEvents(pipeline.accepted, [root], { materials: pipeline.sourceItems, defer: () => {} });
  expect(linked?.tracking?.kind).not.toBe('verification');
});

it('does not merge a new process-verification framework into a cited background method', async () => {
  vi.stubEnv('LLM_PROVIDER', 'mock');
  const root: ResearchEvent = { ...events[0], id: 'background-method', slug: 'background-method', tracking: undefined,
    title: 'Self-consistency improves chain of thought reasoning', sourceType: 'arxiv',
    sourceUrl: originalUrl, paperUrl: originalUrl, githubUrl: undefined, date: '2026-01-01', relatedWorks: [] };
  const readMaterial = createDocumentReader({ directory: dir(), fetchFn: async () => new Response(`<article>
    <h2>Introduction</h2><p>Earlier methods use multiple reasoning traces, including <a href="#bib-helios">self-consistency</a>.
    Writing verifier logic manually is labor-intensive. We encode process verification as the task of adhering to a text-based policy.
    We formulate reasoning under policy compliance and introduce our own framework.</p>
    <h2>References</h2><li id="bib-helios"><a href="${originalUrl}">Self-consistency</a></li></article>`) });
  const pipeline = await runPipeline([{ ...source, title: 'interwhen: Steering reasoning models with process verification' }], [], { readMaterial });
  const [linked] = await linkIncomingEvents(pipeline.accepted, [root], { materials: pipeline.sourceItems, defer: () => {} });
  expect(linked).toBeDefined();
  expect(linked.tracking?.relation).not.toBe('same-event');
});

it('keeps an ordinary new paper independent and skips its model processing on an identical rerun', async () => {
  vi.stubEnv('LLM_PROVIDER', 'mock');
  const fetchFn = vi.fn(async () => new Response(`<article><h2>Main result</h2><p>${'We introduce a new theorem proving model with a different search algorithm. '.repeat(8)}</p></article>`));
  const readMaterial = createDocumentReader({ fetchFn, directory: dir() });
  const first = await runPipeline([source], [], { readMaterial });
  const [event] = await linkIncomingEvents(first.accepted, []);
  expect(event.tracking?.relation).toBe('independent');
  const second = await runPipeline([source], [], { readMaterial, existingFingerprints: new Map(first.fingerprints) });
  expect(second.accepted).toHaveLength(0);
  expect(fetchFn).toHaveBeenCalledTimes(1);
});

it('does not treat navigation or an unreferenced abstract page as a paper body', () => {
  const parsed = parsePaperHtml('<nav><a href="https://github.com/unrelated/project">Menu</a></nav><div>Abstract only</div>', source.url!);
  expect(parsed.text).toBe(''); expect(parsed.citations).toEqual([]);
});

it('binds an unseen model family version through its author-linked repository, while an audit remains separate', async () => {
  const repo = 'https://github.com/independent-lab/Noether-Prover';
  const root: ResearchEvent = { ...events[0], id: 'noether', slug: 'noether', tracking: undefined, sourceType: 'github', sourceUrl: repo, githubUrl: undefined };
  const raw = { ...source, title: 'Noether-Prover-V3: New formal proof capabilities', abstract: 'We introduce Noether-Prover-V3, a new language model for formal theorem proving.' };
  const read = await createDocumentReader({ directory: dir(), fetchFn: async () => new Response(`<article>
    <a href="${repo}-V3">Authors’ code</a><div class="ltx_abstract">Abstract</div><h2>Results</h2><p>${'The model generates Lean proofs for mathematical theorems. '.repeat(5)}</p></article>`) })(raw);
  expect(bindDeclaredRelease(read, [root])).toMatchObject({ responseEvidence: { kind: 'followup', targetUrl: repo } });
  expect(bindDeclaredRelease({ ...read, abstract: 'We audit the original model and found a mismatch.' }, [root]).responseEvidence).toBeUndefined();
});
