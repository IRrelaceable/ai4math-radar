import type { ResearchSource } from './index';
import { sourceFetch } from './http';
import { articleReferenceUrls, decodeEntities } from './rss';
import { datedHtmlSections } from './datedHtml';

/** Collect the current dated release notice; subsequent edits are watched by section. */
export function createChangelogSource(id: string, label: string, url: string, fetchFn = sourceFetch): ResearchSource {
  return { id, label, sourceTier: 'S1', defaultEventType: 'Research',
    async fetchRecent({ since, limit } = {}) {
      if (limit === 0) return [];
      const response = await fetchFn(url, { signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error(`${label} returned HTTP ${response.status}`);
      const html = await response.text();
      const sections = datedHtmlSections(html).sort((a, b) => b.date.localeCompare(a.date));
      if (!sections.length) throw new Error(`${label} exposed no dated notices`);
      const latest = sections[0];
      if (since && latest.date < since) return [];
      const title = decodeEntities(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? label);
      return [{ id: `${id}:${url}`, sourceId: id, title: `${title} — ${latest.date}`,
        abstract: latest.text, url, publishedAt: latest.date, source: label,
        sourceType: 'blog', sourceTier: 'S1', eventType: 'Research', allowNonAI4Math: true,
        researchArea: 'Theorem Proving & Formal Mathematics', referenceUrls: articleReferenceUrls(latest.html, url),
      }];
    },
  };
}
