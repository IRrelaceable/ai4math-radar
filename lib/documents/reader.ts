import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { DocumentReading, RawResearchItem } from '@/types';
import { arxivVersionOf } from '@/lib/utils';
import { sourceFetch } from '@/lib/sources/http';
import { articleReferenceUrls, decodeEntities } from '@/lib/sources/rss';
import { pdfEvidence } from '@/lib/sources/evidence';
import { readState, writeState } from '@/lib/db/state';

const CAPTURE_LIMIT = 400_000;
const MODEL_LIMIT = 12_000;
type Section = DocumentReading['sections'][number];
interface Snapshot { url: string; version?: number; text: string; reading: DocumentReading }
const plain = (value: string) => decodeEntities(value.replace(/<(script|style|nav|footer|aside)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' '));
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

/** HTML headings, references and surrounding source prose, without a project allowlist. */
export function parsePaperHtml(html: string, url: string) {
  const body = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(html)?.[1]
    ?? /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1] ?? '';
  const headings = [...body.matchAll(/<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/gi)];
  const sections: Section[] = [];
  const opening = plain(body.slice(0, headings[0]?.index));
  if (opening) sections.push({ heading: 'Opening', text: opening });
  headings.forEach((heading, index) => {
    const text = plain(body.slice(heading.index! + heading[0].length, headings[index + 1]?.index));
    if (text) sections.push({ heading: plain(heading[1]), text });
  });
  const citations: DocumentReading['citations'] = [];
  const bibliography = new Map<string, string[]>();
  for (const entry of body.matchAll(/<(li|div)\b[^>]*\bid=["']([^"']+)["'][^>]*>([\s\S]*?)<\/\1>/gi)) {
    const refs = articleReferenceUrls(entry[3], url);
    if (refs?.length) bibliography.set(entry[2], refs);
  }
  for (const paragraph of body.matchAll(/<(p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const context = plain(paragraph[2]).slice(0, 1400);
    const refs = articleReferenceUrls(paragraph[2], url) ?? [];
    for (const link of paragraph[2].matchAll(/href=["']#([^"']+)["']/gi)) refs.push(...(bibliography.get(link[1]) ?? []));
    for (const ref of new Set(refs)) citations.push({ url: ref, context });
  }
  const refs = articleReferenceUrls(body, url) ?? [];
  for (const ref of refs) if (!citations.some(({ url }) => url === ref)) citations.push({ url: ref, context: '' });
  const abstractAt = body.search(/class=["'][^"']*\bltx_abstract\b/i);
  const declaredRepositories = abstractAt > 0 ? (articleReferenceUrls(body.slice(0, abstractAt), url) ?? [])
    .filter((url) => /^https:\/\/github\.com\/[^/]+\/[^/#?]+\/?$/i.test(url)) : [];
  return { text: plain(body), sections, citations: citations.slice(0, 1200), declaredRepositories };
}

function selectSections(sections: Section[], citations: DocumentReading['citations']): string {
  const priority = (heading: string) => /conclu|limitation|discussion|main result|theorem|abstract/i.test(heading) ? 0
    : /intro|method|experiment|evaluation|result/i.test(heading) ? 1 : /references|bibliography/i.test(heading) ? 3 : 2;
  // Reserve space for conclusions/limitations and citation contexts even for long introductions.
  const selected = sections.map((section, index) => ({ ...section, index }))
    .sort((a, b) => priority(a.heading) - priority(b.heading) || a.index - b.index).slice(0, 10);
  const prose = selected.map(({ heading, text }) => `[${heading}]\n${text.slice(0, 850)}`).join('\n\n');
  const contexts = [...new Set(citations.filter(({ context }) => context &&
    /audit|verif|replic|reproduc|correct|withdraw|retract|extend|critic|mismatch|follow|build on/i.test(context))
    .map(({ url, context }) => `${url}\n${context}`))].slice(0, 5).join('\n\n');
  return `${prose}\n\n[Citation contexts]\n${contexts}`.trim().slice(0, MODEL_LIMIT);
}

function revisionOf(previous: Snapshot, current: Snapshot): NonNullable<DocumentReading['revision']> {
  const prior = new Map(previous.reading.sections.map(({ heading, text }) => [heading, text]));
  const after = new Map(current.reading.sections.map(({ heading, text }) => [heading, text]));
  const changedSections = [...new Set([...prior.keys(), ...after.keys()])].filter((key) => prior.get(key) !== after.get(key));
  const sentences = (text: string) => new Set(text.split(/(?<=[.!?])\s+|\n/).map((s) => s.trim()).filter((s) => s.length > 25));
  const beforeLines = sentences(previous.text), afterLines = sentences(current.text);
  return { previousVersion: previous.version!, previousFingerprint: previous.reading.fingerprint!, changedSections,
    added: [...afterLines].filter((s) => !beforeLines.has(s)).slice(0, 8).map((s) => s.slice(0, 600)),
    removed: [...beforeLines].filter((s) => !afterLines.has(s)).slice(0, 8).map((s) => s.slice(0, 600)) };
}

export function paperDocumentUrl(item: RawResearchItem): string | undefined {
  if (arxivVersionOf(item.url)) return item.url;
  return item.sourceType === 'conference' && item.url && /^https:\/\//.test(item.url) ? item.url : undefined;
}

/** Hydrate exact-version source evidence without a network request. Compact
 * event metadata is deliberately insufficient for replaying citation checks. */
export function readCachedDocument(item: RawResearchItem, directory = path.join(process.cwd(), 'data/ingested/documents')): RawResearchItem | undefined {
  const address = paperDocumentUrl(item);
  if (!address) return undefined;
  const work = arxivVersionOf(address);
  const identity = work ? `arxiv:${work.id}v${work.version}` : address;
  const snapshot = readState<Snapshot | undefined>(path.join(directory, `${hash(identity).slice(0, 32)}.json`), undefined);
  if (snapshot?.reading.status !== 'read') return undefined;
  return { ...item, reading: snapshot.reading,
    referenceUrls: [...new Set([...(item.referenceUrls ?? []), ...snapshot.reading.citations.map(({url}) => url)])] };
}

/** Persistent snapshots are keyed by exact paper version. A failed body read is explicit. */
export function createDocumentReader({ fetchFn = sourceFetch, directory = path.join(process.cwd(), 'data/ingested/documents'),
  now = () => new Date(), retryMs = 60_000 }: { fetchFn?: typeof sourceFetch; directory?: string; now?: () => Date; retryMs?: number } = {}) {
  const memory = new Map<string, Promise<RawResearchItem>>();
  const readSnapshot = (key: string): Snapshot | undefined => {
    try { return readState<Snapshot | undefined>(path.join(directory, `${key}.json`), undefined); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  };
  const save = (key: string, snapshot: Snapshot) => {
    writeState(path.join(directory, `${key}.json`), snapshot);
  };
  async function load(item: RawResearchItem, compare = true): Promise<RawResearchItem> {
    const address = paperDocumentUrl(item);
    if (!address) return item;
    const work = arxivVersionOf(address);
    const version = work?.version;
    const identity = work ? `arxiv:${work.id}v${version}` : address;
    const key = hash(identity).slice(0, 32);
    const cached = readSnapshot(key);
    const hydrate = (snapshot: Snapshot) => ({ ...item, reading: snapshot.reading,
      referenceUrls: [...new Set([...(item.referenceUrls ?? []), ...snapshot.reading.citations.map(({ url }) => url)])] });
    if (cached && now().valueOf() - Date.parse(cached.reading.capturedAt) < (cached.reading.status === 'read' ? 86_400_000 : retryMs)) return hydrate(cached);
    let url = work ? `https://arxiv.org/html/${work.id}v${version}` : address;
    let format: DocumentReading['format'] = 'html';
    try {
      const deadline = AbortSignal.timeout(35_000);
      let resolvedUrl = url;
      const get = async (address: string) => {
        for (let hop = 0; hop <= 4; hop++) {
          const parsed = new URL(address);
          if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port ||
            !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(parsed.hostname) || /(?:^|\.)(?:localhost|local|internal)$/i.test(parsed.hostname)) throw new Error('Unsupported paper redirect');
          const response = await fetchFn(address, { signal: deadline, redirect: 'manual' });
          if (response.status >= 300 && response.status < 400) {
            const location = response.headers.get('location'); await response.body?.cancel();
            if (!location) throw new Error('Paper redirect has no location'); address = new URL(location, address).href; continue;
          }
          resolvedUrl = address; return response;
        }
        throw new Error('Too many paper redirects');
      };
      let response = await get(url);
      url = resolvedUrl;
      if (work && [404, 410].includes(response.status)) {
        await response.body?.cancel(); url = `https://arxiv.org/pdf/${work.id}v${version}`; format = 'pdf'; response = await get(url);
        url = resolvedUrl;
      }
      if (!response.ok) { await response.body?.cancel(); throw new Error(`HTTP ${response.status}`); }
      if (/pdf/i.test(response.headers.get('content-type') ?? '') || /\.pdf(?:$|\?)/i.test(url)) format = 'pdf';
      let parsed: ReturnType<typeof parsePaperHtml>;
      if (format === 'pdf') {
        const evidence = await pdfEvidence(response);
        const pages = evidence.text.split('\n');
        const urls = [...new Set([...evidence.references, ...(evidence.text.match(/https?:\/\/[^\s<>"')]+/g) ?? [])])];
        parsed = { text: evidence.text, sections: pages.map((text, i) => ({ heading: `Page ${i + 1}${i >= pages.length - 2 ? ' — Conclusions / references' : ''}`, text })),
          declaredRepositories: [],
          citations: urls.map((url) => { const at = evidence.text.indexOf(url); return { url, context: at < 0 ? '' : evidence.text.slice(Math.max(0, at - 400), at + url.length + 400) }; }) };
      } else {
        if (Number(response.headers.get('content-length')) > 6_000_000) { await response.body?.cancel(); throw new Error('HTML exceeds the capture budget'); }
        const reader = response.body?.getReader();
        if (!reader) throw new Error('Empty HTML body');
        let html = '', bytes = 0; const decoder = new TextDecoder();
        try { for (;;) { const chunk = await reader.read(); if (chunk.done) break;
          bytes += chunk.value.length; if (bytes > 6_000_000) throw new Error('HTML exceeds the capture budget'); html += decoder.decode(chunk.value, { stream: true });
        } html += decoder.decode(); } finally { await reader.cancel().catch(() => undefined); }
        const pdfMeta = !work && [...html.matchAll(/<meta\b[^>]*>/gi)].find(([tag]) => /name=["']citation_pdf_url["']/i.test(tag))?.[0];
        const pdfLink = pdfMeta && /content=["']([^"']+)["']/i.exec(pdfMeta)?.[1];
        if (pdfLink) {
          url = new URL(decodeEntities(pdfLink), url).href;
          const pdf = await get(url); if (!pdf.ok) { await pdf.body?.cancel(); throw new Error(`Paper PDF returned HTTP ${pdf.status}`); }
          const evidence = await pdfEvidence(pdf); format = 'pdf'; url = resolvedUrl;
          parsed = { text: evidence.text, sections: evidence.text.split('\n').map((text, i) => ({ heading: `Page ${i + 1}`, text })),
            declaredRepositories: [],
            citations: evidence.references.map((url) => ({ url, context: '' })) };
        } else {
          parsed = parsePaperHtml(html, url);
          if (!work && !parsed.sections.some(({ heading }) => /intro|method|result|proof|theorem|conclu|discuss|limitation|section\s*\d/i.test(heading))) throw new Error('Publisher page exposes metadata/abstract without a readable full paper');
        }
      }
      if (parsed.text.length < 100) throw new Error('No usable paper body was extracted');
      const totalCharacters = parsed.text.length;
      const text = parsed.text.slice(0, CAPTURE_LIMIT);
      const sections: Section[] = []; let remaining = CAPTURE_LIMIT;
      for (const section of parsed.sections) { if (remaining <= 0) break;
        sections.push({ heading: section.heading, text: section.text.slice(0, remaining) }); remaining -= section.text.length; }
      const reading: DocumentReading = { status: 'read', format, url, version, capturedAt: now().toISOString(),
        declaredRepositories: parsed.declaredRepositories,
        fingerprint: hash(text), snapshotKey: key, totalCharacters, capturedCharacters: text.length, scope: 'selected-sections',
        truncated: totalCharacters > text.length, sections, citations: parsed.citations, selectedText: selectSections(sections, parsed.citations) };
      // Keep full captured sections in the snapshot, bounded excerpts in each event.
      const snapshot: Snapshot = { url: address, version, text, reading };
      if (compare && work && version! > 1) {
        const previousKey = hash(`arxiv:${work.id}v${version! - 1}`).slice(0, 32);
        if (!readSnapshot(previousKey)) await load({ ...item, url: `https://arxiv.org/abs/${work.id}v${version! - 1}`, reading: undefined }, false);
        const previous = readSnapshot(previousKey);
        if (previous?.reading.status === 'read') reading.revision = revisionOf(previous, snapshot);
      }
      save(key, snapshot);
      return hydrate(snapshot);
    } catch (error) {
      const reading: DocumentReading = { status: 'unavailable', url, format, version, capturedAt: now().toISOString(),
        totalCharacters: 0, capturedCharacters: 0, scope: 'abstract-only', truncated: false, sections: [], citations: [], selectedText: '', failure: String(error) };
      const failed: Snapshot = { url: address, version, text: '', reading };
      save(key, failed); return hydrate(failed);
    }
  }
  return async (item: RawResearchItem): Promise<RawResearchItem> => {
    const key = paperDocumentUrl(item);
    if (!key) return item;
    // Deduplicate downloads, while retaining each source item's own title and abstract.
    if (!memory.has(key)) memory.set(key, load(item));
    const result = await memory.get(key)!;
    return { ...item, reading: result.reading, referenceUrls: [...new Set([...(item.referenceUrls ?? []), ...(result.referenceUrls ?? [])])] };
  };
}

/** The text sent to models is separate from the original abstract. */
export function materialText(item: Pick<RawResearchItem, 'abstract' | 'reading'>): string {
  const reading = item.reading;
  if (!reading) return item.abstract ?? '';
  return [`Original abstract:\n${(item.abstract ?? '').slice(0, 3000)}`,
    reading.revision ? `Version changes (textual differences, not mathematical verification):\n${JSON.stringify(reading.revision).slice(0, 3500)}` : '',
    reading.status === 'read' ? `Read scope: selected sections, ${reading.format}; ${reading.url}\n${reading.selectedText.slice(0, 11000)}` : 'Body unavailable; no full-text conclusions are supported.'].filter(Boolean).join('\n\n');
}

export function compactReading(reading: DocumentReading | undefined): DocumentReading | undefined {
  // Events carry coverage and snapshot pointers. Full excerpts/citations/diffs
  // stay in documents/, avoiding duplicate bodies in every page's archive load.
  return reading && { ...reading, sections: reading.sections.slice(0, 30).map(({ heading }) => ({ heading, text: '' })),
    citations: [], selectedText: '', revision: reading.revision && { ...reading.revision, added: [], removed: [] } };
}
