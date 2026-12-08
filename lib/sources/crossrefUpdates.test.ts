import { expect, it, vi } from "vitest";
import { linkIncomingEvents, eventIdOf } from "@/lib/tracking";
import { createCrossrefUpdateSource } from "./crossrefUpdates";
import type { ResearchEvent } from "@/types";

function paper(slug: string, url: string): ResearchEvent {
  return { id: slug, slug, title: slug, summary: "", significance: "", date: "2020-01-01",
    sourceType: "conference", sourceTier: "S0", sourceUrl: url, paperUrl: url, authors: [], relatedWorks: [],
    createdAt: "", updatedAt: "" };
}

it("retries rate limits and trusts only dated Crossref notices with exact known DOI relations", async () => {
  const target = paper("target", "https://publisher.example/doi/abs/10.1000/Original");
  const other = paper("unrelated", "https://doi.org/10.1000/unrelated");
  const first = { DOI: "10.1000/Fix", title: ["Correction to the result"], published: { "date-parts": [[2020, 4, 5]] },
    "update-to": [{ DOI: "10.1000/ORIGINAL", type: "correction" }] };
  const fetchPage = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "2" } }))
    .mockImplementation(async () => Response.json({ message: { items: [first, first,
      { ...first, DOI: "10.1000/wrong", "update-to": [{ DOI: "10.1000/not-in-archive", type: "retraction" }] },
      { ...first, DOI: "10.1000/partial", "update-to": [{ DOI: "10.1000/original", type: "partial_retraction" }] },
      { ...first, DOI: "10.1000/undated", published: { "date-parts": [[2023]] } },
    ] } }));
  const sleep = vi.fn(async () => {});
  const source = createCrossrefUpdateSource(() => [target, other], fetchPage, sleep);
  const [notice, unexpected] = await source.fetchRecent();
  expect(unexpected).toBeUndefined();
  expect(notice).toMatchObject({ url: "https://doi.org/10.1000/fix", publishedAt: "2020-04-05",
    publicationUpdate: { kind: "correction", targetDois: ["10.1000/original"] } });
  expect(sleep).toHaveBeenCalledWith(2000);
  expect(new URL(String(fetchPage.mock.calls[0][0])).searchParams.get("filter")).toBe("updates:10.1000/original,updates:10.1000/unrelated");

  const event = { ...paper("fix", notice.url!), date: notice.publishedAt! };
  const materials = new Map([[event.slug, notice]]);
  const [linked] = await linkIncomingEvents([event], [target, other], { materials });
  expect(linked.tracking).toMatchObject({ eventId: eventIdOf(target), kind: "correction",
    evidence: { sourceUrl: notice.url, citedUrl: "https://doi.org/10.1000/original" } });
  const defer = vi.fn();
  const ambiguous = { ...notice, publicationUpdate: { kind: "correction" as const, targetDois: ["10.1000/original", "10.1000/unrelated"] } };
  expect(await linkIncomingEvents([event], [target, other], { materials: new Map([[event.slug, ambiguous]]), defer })).toEqual([]);
  expect(defer).toHaveBeenCalledOnce();
});
