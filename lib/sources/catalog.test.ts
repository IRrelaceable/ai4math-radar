import { describe, expect, it } from "vitest";
import { EVENT_TYPES, SOURCE_TIERS } from "@/types";
import { OFFICIAL_SOURCE_DEFINITIONS, SOURCE_TIER_TABLE, createOfficialSource, resolveSourceTier } from "./catalog";
import { getLiveResearchSources } from "./index";
import { createRssSource, mentionsKeyword, parseFeedBlock } from "./rss";
import type { EventType } from "@/types";

describe("official source catalog", () => {
  it("covers every primary ecosystem class", () => {
    const categories = new Set(
      OFFICIAL_SOURCE_DEFINITIONS.map((source) => source.defaultEventType ?? "Research")
    );
    for (const type of EVENT_TYPES) expect(categories.has(type)).toBe(true);
  });

  it("creates one source adapter per catalog entry", () => {
    const sources = OFFICIAL_SOURCE_DEFINITIONS.map((definition) => createOfficialSource(definition));
    expect(sources).toHaveLength(OFFICIAL_SOURCE_DEFINITIONS.length);
    expect(new Set(sources.map((source) => source.id)).size).toBe(sources.length);
  });

  it("assigns a valid S0-S4 tier to every catalog source", () => {
    for (const source of OFFICIAL_SOURCE_DEFINITIONS) {
      expect(
        SOURCE_TIERS as readonly string[],
        `${source.id} tier`
      ).toContain(source.sourceTier);
    }
  });

  it("groups every registered live source onto exactly one tier board", () => {
    const sources = Object.values(getLiveResearchSources());
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) {
      expect(SOURCE_TIERS as readonly string[], `${source.id} tier`).toContain(
        source.sourceTier
      );
    }
    // arxiv + github are the S0 primary-research anchors.
    expect(getLiveResearchSources().arxiv.sourceTier).toBe("S0");
    expect(getLiveResearchSources().github.sourceTier).toBe("S0");
  });

  it("spans all five tiers across the full registry (boards are never empty)", () => {
    const tiers = new Set(
      Object.values(getLiveResearchSources()).map((source) => source.sourceTier)
    );
    for (const tier of SOURCE_TIERS) expect(tiers.has(tier)).toBe(true);
  });

  it("keeps built-in and catalog sources in one tier table", () => {
    expect(SOURCE_TIER_TABLE.arxiv).toBe("S0");
    expect(SOURCE_TIER_TABLE.github).toBe("S0");
    expect(SOURCE_TIER_TABLE["openai-news"]).toBe("S1");
    expect(SOURCE_TIER_TABLE["terence-tao-blog"]).toBe("S2");
    expect(SOURCE_TIER_TABLE["quanta-mathematics"]).toBe("S3");
    expect(SOURCE_TIER_TABLE["math-and-ai"]).toBe("S4");
  });

  it("resolves tiers by source URL host", () => {
    expect(resolveSourceTier({ sourceUrl: "https://arxiv.org/abs/1" })).toBe("S0");
    expect(resolveSourceTier({ sourceUrl: "https://github.com/org/repo" })).toBe("S0");
    expect(resolveSourceTier({ sourceUrl: "https://terrytao.wordpress.com/post" })).toBe("S2");
    expect(resolveSourceTier({ sourceUrl: "https://www.quantamagazine.org/story" })).toBe("S3");
    expect(resolveSourceTier({ sourceUrl: "https://mathandai.org/declaration" })).toBe("S4");
    expect(resolveSourceTier({ sourceUrl: "https://unknown.example/post" })).toBeUndefined();
  });

  it("classifies observed funding and policy headline wording", () => {
    const ruleFor = (id: string) =>
      OFFICIAL_SOURCE_DEFINITIONS.find((source) => source.id === id)?.eventTypeRules ?? [];
    const classified = (id: string, title: string): EventType | undefined =>
      (ruleFor(id) as { keywords: string[]; eventType: EventType }[]).find((rule) =>
        mentionsKeyword(title, rule.keywords)
      )?.eventType;

    expect(classified("simons-foundation-news", "New $70M Philanthropic Effort Creates 120 Research Positions")).toBe("Funding");
    expect(classified("mit-news-math", "NSF renews support for MIT-led AI and physics institute")).toBe("Funding");
    expect(classified("newton-institute", "Statement from INI Director on 722 OpenAI results")).toBe("PolicyCommunity");
    expect(classified("matrix-institute", "MATRIX and South Australian Department for Education Launch 2025 MathsCraft Partnership")).toBe("PolicyCommunity");
  });

  it("does not pull award headlines into funding", () => {
    const rules = OFFICIAL_SOURCE_DEFINITIONS.find((source) => source.id === "austms-news")?.eventTypeRules ?? [];
    const classified = (title: string) =>
      (rules as { keywords: string[]; eventType: EventType }[]).find((rule) =>
        mentionsKeyword(title, rule.keywords)
      )?.eventType;

    expect(classified("Call for nominations for AustMS prizes, awards and fellowships 2026")).toBe("PolicyCommunity");
    expect(classified("Congratulations to Professor John Cannon")).toBe("People");
    expect(classified("Professor Andrei Okounkov awarded Frederic Esser Nemmers Prize")).toBe("People");
    expect(classified('Professor receives a medal for supporting mathematics education')).toBe('People');
  });

  it('filters general-science funding before assigning the Funding class', async () => {
    const definition = OFFICIAL_SOURCE_DEFINITIONS.find(s => s.id === 'simons-foundation-news')!;
    const titles = ['Foundation commits $25 million to autism research',
      'New philanthropic effort supports neuroscience',
      'New $70M philanthropic effort creates AI research positions',
      'Foundation awards a mathematics research grant'];
    const source = createRssSource({...definition, feedUrl: definition.url, fetchFn: async () => new Response(
      `<rss><channel>${titles.map((title, i) => `<item><title>${title}</title><link>https://example.org/${i}</link></item>`).join('')}</channel></rss>`
    )});
    const kept = await source.fetchRecent();
    expect(kept.map(e => e.title)).toEqual(titles.slice(2));
    expect(kept.map(e => e.eventType)).toEqual(['Funding', 'Funding']);
  });

  it('does not classify ordinary technical support as funding', () => {
    const rules = OFFICIAL_SOURCE_DEFINITIONS.find(s => s.id === 'mit-news-math')!.eventTypeRules!;
    expect(rules.find(rule => mentionsKeyword('New AI model supports mathematical reasoning', rule.keywords))).toBeUndefined();
    expect(rules.find(rule => mentionsKeyword('NSF renews support for an AI institute', rule.keywords))?.eventType).toBe('Funding');
  });

  it("normalizes RSS and Atom metadata", () => {
    const parsed = parseFeedBlock(`
      <entry>
        <id>https://example.org/post</id>
        <title>AI &amp; theorem proving</title>
        <link href="https://example.org/post"/>
        <published>2026-10-20T00:00:00Z</published>
        <summary>A new &lt;b&gt;formal proof&lt;/b&gt; result.</summary>
      </entry>
    `);
    expect(parsed.title).toBe("AI & theorem proving");
    expect(parsed.url).toBe("https://example.org/post");
    expect(parsed.publishedAt).toBe("2026-10-20");
    expect(parsed.summary).toContain("formal proof");
  });
});
