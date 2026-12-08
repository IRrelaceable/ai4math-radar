import { afterEach, expect, it, vi } from 'vitest';
import { runPipeline } from '@/agents/researchTracker/tracker';
import { events } from '@/data/seed/events';
import { buildTrackedEvents, eventIdOf, linkIncomingEvents, updatesOf } from './tracking';
import { detectWatchChanges } from './watch';
import { planWatchTargets } from './watch/targets';
import type { RawResearchItem, ResearchEvent } from '@/types';
afterEach(() => vi.unstubAllEnvs());

it('processes an untouched synthetic project through revisions, withdrawal, duplicate coverage and independent work', async () => {
  vi.stubEnv('LLM_PROVIDER', 'mock');
  const root: ResearchEvent = { ...events[0], id: 'heldout-project', slug: 'heldout-project',
    title: 'Helios geometric proof search', summary: 'A new AI model for formal mathematical proofs.',
    sourceType: 'arxiv', sourceUrl: 'https://arxiv.org/abs/2611.99990v1', paperUrl: 'https://arxiv.org/abs/2611.99990v1',
    githubUrl: undefined, tracking: undefined, relatedWorks: [], entities: undefined, date: '2026-11-01' };
  const raw = (id: string, abstract: string): RawResearchItem => ({ id, title: root.title, abstract,
    url: `https://arxiv.org/abs/2611.99990${id}`, source: 'arXiv', sourceType: 'arxiv', publishedAt: '2026-11-24' });
  const materials = [raw('v2', 'We improve theorem proving with large language models. arXiv comment: Revised main proof.'),
    raw('v3', 'Theorem proving with large language models. arXiv comment: This paper has been withdrawn by the authors.'),
    { ...raw('new', 'We introduce an independent large language model for mathematical proof search.'), title: 'A different research project', url: 'https://arxiv.org/abs/2611.99989v1' }];
  const pipeline = await runPipeline(materials, []);
  expect(pipeline.accepted).toHaveLength(3);
  const linked = await linkIncomingEvents(pipeline.accepted, [root], { materials: pipeline.sourceItems });
  expect(linked[0].tracking).toMatchObject({ eventId: eventIdOf(root), kind: 'followup' });
  expect(linked[1].tracking).toMatchObject({ eventId: eventIdOf(root), kind: 'retraction' });
  expect(linked[2].tracking?.relation).toBe('independent');
  const duplicate = { ...linked[0], id: 'duplicate', slug: 'duplicate', tracking: undefined };
  const [report] = await linkIncomingEvents([duplicate], [root, ...linked], { materials: new Map([['duplicate', materials[0]]]) });
  expect(report.tracking?.kind).toBe('report');
  const tracked = buildTrackedEvents([root, ...linked, report]).find(({ id }) => id === eventIdOf(root))!;
  expect(updatesOf(tracked)).toHaveLength(3);
});

it('watches a separately archived HTML changelog, recovering an edited date once without duplicating progress', async () => {
  const root: ResearchEvent = { ...events[0], id: 'heldout-html', slug: 'heldout-html', tracking: undefined,
    sourceUrl: 'https://research.example/helios/CHANGELOG.html', date: '2026-11-01' };
  const [plan] = planWatchTargets([root], []);
  expect(plan.document.fetchUrl).toBe(root.sourceUrl);
  const html = (body: string) => `<html><h2 id="auto"><a id="2026-11-23"></a>2026-11-23</h2><p>${body}</p></html>`;
  const initial = await detectWatchChanges([plan.document], {}, async () => new Response(html('Second version.')));
  expect(initial.changes).toHaveLength(0);
  const changed = await detectWatchChanges([plan.document], initial.nextState, async () => new Response(html('Second version. Corrected Lemma 4.')));
  expect(changed.changes).toHaveLength(1);
  expect(changed.changes[0]).toMatchObject({ date: '2026-11-23', anchor: '2026-11-23', previousText: 'Second version.' });
  const state = structuredClone(changed.nextState);
  state[plan.document.id].pending = [];
  const repeated = await detectWatchChanges([plan.document], state, async () => new Response(html('Second version. Corrected Lemma 4.')));
  expect(repeated.changes).toHaveLength(0);
});
