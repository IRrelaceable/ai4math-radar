import type { ResearchEvent } from "@/types";

export function normalizeDoi(value: string | undefined): string | undefined {
  const doi = typeof value === "string" ? value.trim().toLowerCase() : undefined;
  return doi && /^10\.\d{4,9}\/[a-z0-9._;()+/:\-]+$/.test(doi) ? doi : undefined;
}

export function doiOf(raw: string | undefined): string | undefined {
  if (!raw || !URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  const path = /^(?:dx\.)?doi\.org$/.test(url.hostname)
    ? url.pathname.slice(1)
    : /\/doi\/(?:full\/|abs\/|pdf\/|epdf\/)?(10\..+)$/i.exec(url.pathname)?.[1];
  try { return path ? normalizeDoi(decodeURIComponent(path).replace(/\/$/, "")) : undefined; }
  catch { return undefined; }
}

export function paperDois(event: ResearchEvent): string[] {
  return [...new Set([event.sourceUrl, event.paperUrl, ...(event.papers ?? []).map(({ url }) => url)]
    .flatMap((url) => doiOf(url) ?? []))];
}
