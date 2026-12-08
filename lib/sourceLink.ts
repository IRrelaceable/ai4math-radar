import type { ResearchEvent } from "@/types";

/** The original artifact is a separate field so the report keeps its identity. */
export function displayedSource(event: Pick<ResearchEvent, "originalSource" | "sourceTier" | "paperUrl" | "sourceUrl">) {
  if (event.originalSource) return { url: event.originalSource.url, kind: "original" as const };
  if (event.sourceTier === "S3") return { url: event.sourceUrl, kind: "report" as const };
  return { url: event.paperUrl ?? event.sourceUrl, kind: "source" as const };
}

/** Link identity for matching one evidence item, independent of display labels. */
export function sourceLinkKey(raw: string | undefined): string | undefined {
  if (!raw || !URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  const host = url.hostname.replace(/^www\./, "");
  const path = url.pathname.replace(/\/$/, "");
  if (host === "arxiv.org") return `${host}${path.replace(/^\/pdf\//, "/abs/").replace(/\.pdf$/, "")}`;
  if (host === "doi.org") return `${host}${path.toLowerCase()}`;
  if (host === "github.com") return `${host}${path.replace(/^\/[^/]+\/[^/]+/, (repo) => repo.toLowerCase())}`;
  const section = url.hash.startsWith("#:~:text=") ? url.hash : "";
  return `${host}${path}${url.search}${section}`;
}
