import { articleReferenceUrls, decodeEntities } from './rss';

/** Read only the article region, excluding navigation, scripts and related-site chrome. */
export function articleEvidence(html: string, base: string) {
  const region = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(html)?.[1]
    ?? /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1] ?? '';
  const clean = region.replace(/<(script|style|nav|footer|aside)\b[\s\S]*?<\/\1>/gi, ' ');
  return {
    text: decodeEntities(clean.replace(/<[^>]+>/g, ' ')),
    references: articleReferenceUrls(clean, base) ?? [],
  };
}

/**
 * Some arXiv HTML builds print repository URLs as plain text instead of
 * <a href>. Those citations are still decisive release evidence, so recover
 * them from the rendered prose. The caller filters the result against the
 * known release repositories before attaching anything.
 */
export function proseReferenceUrls(text: string): string[] {
  const urls = new Set<string>();
  const clean = (url: string) => url.replace(/[.,;]+$/, "");
  for (const match of text.matchAll(/https?:\/\/[^\s"'<>\])]+/gi)) urls.add(clean(match[0]));
  for (const match of text.matchAll(/(?<![A-Za-z0-9/])github\.com\/[^\s"'<>\])]+/gi)) {
    urls.add(`https://${clean(match[0])}`);
  }
  return [...urls];
}

/** PDF fallback is local parsing, with no model request and no execution of PDF actions. */
export async function pdfEvidence(response: Response) {
  const maxBytes = 12 * 1024 * 1024;
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw new Error('PDF exceeds the evidence size budget');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('PDF body unavailable');
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) { await reader.cancel(); throw new Error('PDF exceeds the evidence size budget'); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  let expired = false;
  let cleanup: (() => Promise<void>) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const extraction = async () => {
    const { getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(bytes, { isEvalSupported: false });
    let closing: Promise<void> | undefined;
    cleanup = () => closing ??= Promise.resolve().then(() => pdf.destroy());
    try {
      if (expired) throw new Error('PDF evidence parsing timed out');
      if (pdf.numPages > 120) throw new Error('PDF exceeds the evidence page budget');
      const text: string[] = [];
      const references = new Set<string>();
      for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
        if (expired) throw new Error('PDF evidence parsing timed out');
        const page = await pdf.getPage(pageNo);
        const content = await page.getTextContent();
        text.push(content.items.map((item) => 'str' in item ? item.str : '').join(' '));
        for (const annotation of await page.getAnnotations()) {
          if (annotation.url && /^https?:\/\//i.test(annotation.url)) references.add(annotation.url);
        }
        page.cleanup();
      }
      return { text: text.join('\n'), references: [...references] };
    } finally { await cleanup(); }
  };
  // The HTTP signal only bounds downloading. Bound parsing and cleanup too;
  // a referenced deadline keeps this async work alive until result or failure.
  try {
    return await Promise.race([extraction(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        expired = true;
        void cleanup?.().catch(() => undefined);
        reject(new Error('PDF evidence parsing timed out'));
      }, 30_000);
    })]);
  } finally { clearTimeout(timer); }
}
