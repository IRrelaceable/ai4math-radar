import { describe, expect, it, vi, afterEach } from "vitest";
import fs from "node:fs";
import { registerCustomSource, createCustomSources } from "./custom";

describe("custom source validation", () => {
  it("rejects an invalid source type", () => {
    expect(() =>
      registerCustomSource({
        id: "bad-source",
        label: "Bad source",
        mode: "rss",
        url: "https://example.org/feed.xml",
        sourceType: "not-a-source-type" as never,
        sourceTier: "S1",
      })
    ).toThrow(/sourceType must be one of/);
  });

  it("rejects an invalid source tier", () => {
    expect(() =>
      registerCustomSource({
        id: "bad-source",
        label: "Bad source",
        mode: "rss",
        url: "https://example.org/feed.xml",
        sourceType: "news",
        sourceTier: "S9" as never,
      })
    ).toThrow(/sourceTier must be one of/);
  });

  it("rejects an invalid default event type", () => {
    expect(() =>
      registerCustomSource({
        id: "bad-source",
        label: "Bad source",
        mode: "page",
        url: "https://example.org/",
        sourceType: "news",
        sourceTier: "S1",
        defaultEventType: "Education" as never,
      })
    ).toThrow(/defaultEventType must be one of/);
  });

  it("rejects non-string keyword entries", () => {
    expect(() =>
      registerCustomSource({
        id: "bad-source",
        label: "Bad source",
        mode: "rss",
        url: "https://example.org/feed.xml",
        sourceType: "news",
        sourceTier: "S3",
        includeKeywords: ["math", 42] as never,
      })
    ).toThrow(/includeKeywords must be an array of strings/);
  });

  it("rejects a non-boolean matchTitleOnly", () => {
    expect(() =>
      registerCustomSource({
        id: "bad-source",
        label: "Bad source",
        mode: "rss",
        url: "https://example.org/feed.xml",
        sourceType: "news",
        sourceTier: "S3",
        matchTitleOnly: "yes" as never,
      })
    ).toThrow(/matchTitleOnly must be a boolean/);
  });
});

describe("custom RSS keyword passthrough", () => {
  afterEach(() => vi.restoreAllMocks());

  it("applies include/exclude keywords from the config file", async () => {
    const definition = {
      id: "cn-math-lead",
      label: "Chinese math lead",
      mode: "rss",
      url: "https://example.org/feed.xml",
      sourceType: "news",
      sourceTier: "S3",
      allowNonAI4Math: true,
      includeKeywords: ["数学", "证明"],
      excludeKeywords: ["招聘"],
    };
    vi.spyOn(fs, "readFileSync").mockReturnValue(JSON.stringify([definition]));

    const fetchFn = vi.fn().mockResolvedValue({
      ok: true,
      text: async () =>
        `<rss><channel>` +
        `<item><title>AI 证明新定理</title><link>https://example.org/a</link><description>数学突破</description></item>` +
        `<item><title>招聘算法工程师</title><link>https://example.org/b</link><description>数学团队</description></item>` +
        `<item><title>无关新闻</title><link>https://example.org/c</link><description>天气</description></item>` +
        `</channel></rss>`,
      headers: { get: () => "application/xml" },
    }) as unknown as typeof fetch;
    const source = createCustomSources(fetchFn)[0];
    const items = await source.fetchRecent({ limit: 10 });
    // Only the first item has an include keyword ("证明"/"数学") and no
    // exclude keyword; the recruitment item is dropped by exclusion.
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe("AI 证明新定理");
    expect(items[0].sourceTier).toBe("S3");
  });
});
