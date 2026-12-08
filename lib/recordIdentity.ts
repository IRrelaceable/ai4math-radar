/** Identity of an owned source artifact, never an incidental citation. */
export function canonicalRecordUrl(address: string): string {
  try {
    const url = new URL(address);
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
    if (/(^|\.)arxiv\.org$/.test(url.hostname)) {
      const work = /^\/(?:abs|pdf)\/(.+?)(?:\.pdf)?\/?$/.exec(url.pathname);
      if (work) return `arxiv:${work[1].replace(/v1$/, '')}`;
    }
    if (url.hostname === 'doi.org' || url.hostname === 'dx.doi.org') return `doi:${decodeURIComponent(url.pathname.slice(1)).toLowerCase()}`;
    url.pathname = url.pathname.replace(/\/+$/, '');
    for (const key of [...url.searchParams.keys()]) {
      if (/^utm_|^(fbclid|gclid|ref_src)$/i.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    return url.toString();
  } catch { return address; }
}
