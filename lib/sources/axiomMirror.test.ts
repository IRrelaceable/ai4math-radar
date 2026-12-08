import { expect, it, vi } from "vitest";
import { OFFICIAL_SOURCE_DEFINITIONS } from "./catalog";
import { createAxiomResearchSource, parseAxiomMirror } from "./axiomMirror";
import type { RawResearchItem } from "@/types";
import type { ResearchSource } from "./index";

const README = `# The Minimal Model Program in Lean

A Lean 4 (v4.35.0) formalization of the minimal model program for log canonical pairs in dimension at most four, built on Mathlib.

The four-dimensional theorem follows OpenAI, *Termination for projective log canonical fourfolds with rational boundary* (2026). Lean's kernel checks every proof.`;

const definition = OFFICIAL_SOURCE_DEFINITIONS.find(({ id }) => id === "axiom-research")!;

function mirrorFetch() {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("api.github.com/repos/AxiomMath/MMP")) {
      return new Response(JSON.stringify({ created_at: "2026-11-16T18:42:15Z" }), { status: 200 });
    }
    if (url.includes("raw.githubusercontent.com/AxiomMath/MMP")) {
      return new Response(README, { status: 200 });
    }
    return new Response(null, { status: 503 });
  });
}

it("keeps the publisher URL while deriving mirror evidence and release binding", () => {
  const [item] = parseAxiomMirror(README, "2026-11-16T18:42:15Z");
  expect(item).toMatchObject({
    url: "https://axiommath.ai/research/the-minimal-model-program-formalized/",
    publishedAt: "2026-11-16",
    sourceId: "axiom-research",
    sourceType: "blog",
    responseEvidence: { kind: "response", targetUrl: "https://github.com/openai/math" },
  });
  expect(item.abstract).toContain("follows OpenAI");
  expect(item.referenceUrls).toContain("https://github.com/AxiomMath/MMP");
  expect(parseAxiomMirror(README, "not-a-date")).toEqual([]);
});

it("falls back to the GitHub mirror and reports a partial fetch", async () => {
  const primary: ResearchSource = {
    id: "axiom-research", label: "primary",
    async fetchRecent() { throw new Error("sitemap timeout"); },
  };
  const source = createAxiomResearchSource(definition, { fetchFn: mirrorFetch(), primary });
  const items = await source.fetchRecent({ since: "2026-10-06", limit: 5 });
  expect(items).toHaveLength(1);
  expect(items[0].url).toBe("https://axiommath.ai/research/the-minimal-model-program-formalized/");
  expect(source.lastFetchIssue).toContain("GitHub-hosted release README");
});

it("does not report a fallback when the official sitemap succeeds", async () => {
  const official: RawResearchItem[] = [{
    id: "official", title: "Axiom research note", source: "Axiom Math", sourceType: "news",
    publishedAt: "2026-11-20", url: "https://axiommath.ai/research/another-note/",
  }];
  const primary: ResearchSource = {
    id: "axiom-research", label: "primary",
    async fetchRecent() { return official; },
  };
  const unused = vi.fn(async () => new Response(null, { status: 503 }));
  const source = createAxiomResearchSource(definition, { fetchFn: unused, primary });
  expect(await source.fetchRecent()).toEqual(official);
  expect(source.lastFetchIssue).toBeUndefined();
  expect(unused).not.toHaveBeenCalled();
});
