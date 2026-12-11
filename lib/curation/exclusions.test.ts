import { expect, it, vi } from 'vitest';
import { scopeExclusion } from './exclusions';
import { mergeEvents } from '@/lib/db/seedStore';
import { events } from '@/data/seed/events';
import { classifyItem } from '@/agents/researchTracker/classifier';
import { runPipeline } from '@/agents/researchTracker/tracker';

it.each([
  'https://arxiv.org/abs/2604.24245v9',
  'https://arxiv.org/pdf/2604.24245v2.pdf',
  'https://arxiv.org/html/2604.24245v3',
  'https://export.arxiv.org/abs/2604.24245',
  'https://doi.org/10.48550/arXiv.2604.24245',
])('retains a reviewed exclusion across version and source URL changes: %s', url => {
  expect(scopeExclusion({ url })?.category).toBe('chemistry-biology');
});

it('excludes reviewed seed records and renamed feed aliases before the public merge', () => {
  const removed = { ...events[0], slug: 'renamed-feed-alias', sourceUrl: 'https://arxiv.org/abs/2502.18864v9' };
  expect(mergeEvents([removed], [{ ...removed, slug: 'second-alias' }])).toEqual([]);
});

it('does not exclude mathematical research merely because it cites an excluded application', () => {
  const original = { ...events[0], url: 'https://arxiv.org/abs/2699.98765', sourceUrl: 'https://arxiv.org/abs/2699.98765',
    paperUrl: undefined, title: 'A new symbolic regression algorithm', abstract: 'A neural symbolic regression method discovers mathematical expressions.',
    relatedWorks: [{ title: 'Application', url: 'https://arxiv.org/abs/2604.24245', relation: 'related' as const }] };
  expect(scopeExclusion(original)).toBeUndefined();
  expect(classifyItem({ ...original, source: 'arXiv' }).isAI4Math).toBe(true);
  expect(mergeEvents([original], [])).toHaveLength(1);
});

it('rejects reviewed applications before reading or enrichment, even with source-level overrides', async () => {
  const readMaterial = vi.fn();
  const item = { id: 'new-feed-alias', title: 'Symbolic regression for reaction analysis',
    abstract: 'A neural network learns a symbolic regression model.', source: 'fixture', sourceId: 'event-response-search',
    sourceType: 'arxiv' as const, url: 'https://arxiv.org/abs/2604.24245v9',
    researchArea: 'Mathematical Discovery & Symbolic Computation' as const, eventType: 'Research' as const, allowNonAI4Math: true };
  const result = await runPipeline([item], [], { readMaterial, papers: new Map([['https://arxiv.org/abs/2604.24245', events[0]]]) });
  expect(result.accepted).toEqual([]);
  expect(result.rejected[0].reason).toContain('Reviewed scope exclusion');
  expect(result.fingerprints).toEqual([]);
  expect(readMaterial).not.toHaveBeenCalled();
});
