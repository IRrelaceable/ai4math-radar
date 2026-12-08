import { describe, it, expect } from "vitest";
import type { LLMProvider } from "@/lib/llm/provider";
import type { ResearchEvent } from "@/types";
import { repairChineseFields } from "./repair";

const base = {
  id: "evt_test",
  slug: "test-event",
  title: "A new bound for Toeplitz operators",
  summary: "The paper proves a convolution bound.",
  significance: "It sharpens the classical estimate.",
  date: "2026-11-01",
  sourceUrl: "https://example.org/a",
} as ResearchEvent;

/** Provider that answers with a complete Chinese translation block. */
const zhOK: LLMProvider = {
  id: "test",
  complete: async () =>
    "TITLE_ZH: Toeplitz 算子的新界\nSUMMARY_ZH: 论文证明了一个卷积界。\nWHY IT MATTERS_ZH: 它改进了经典估计。",
};

/** Provider that answers but drops the Chinese block entirely. */
const zhMissing: LLMProvider = {
  id: "test",
  complete: async () => "TITLE_ZH: x\nSUMMARY_ZH: y\nWHY IT MATTERS_ZH: z",
};

/** Provider that fails like a network error. */
const zhFail: LLMProvider = {
  id: "test",
  complete: async () => {
    throw new Error("provider down");
  },
};

describe("repairChineseFields", () => {
  it("returns a complete event untouched without calling the model", async () => {
    const complete: ResearchEvent = {
      ...base,
      translations: { zh: { title: "新界", summary: "证明了卷积界。", significance: "改进了估计。" } },
    };
    let called = false;
    const counting: LLMProvider = {
      id: "test",
      complete: async () => {
        called = true;
        return "";
      },
    };
    const result = await repairChineseFields(complete, counting);
    expect(result.missing).toEqual([]);
    expect(result.event).toBe(complete);
    expect(called).toBe(false);
  });

  it("fills only the fields that were missing and keeps good translations", async () => {
    // title is already Chinese; summary is English garbage → only summary
    // and significance should be replaced, title preserved.
    const partial: ResearchEvent = {
      ...base,
      translations: { zh: { title: "Toeplitz 算子的新界", summary: "The paper proves a bound." } },
    };
    const result = await repairChineseFields(partial, zhOK);
    expect(result.missing).toEqual([]);
    expect(result.event.translations?.zh?.title).toBe("Toeplitz 算子的新界");
    expect(result.event.translations?.zh?.summary).toBe("论文证明了一个卷积界。");
    expect(result.event.translations?.zh?.significance).toBe("它改进了经典估计。");
  });

  it("keeps the event held when the reply has no Chinese", async () => {
    const result = await repairChineseFields(base, zhMissing);
    // translateToChinese only requires non-empty title+summary labels, so the
    // placeholder title sticks — but without CJK the summary (and the
    // significance gap) remain, which is what keeps the event out of the
    // archive until a real translation arrives.
    expect(result.missing).toEqual(["summary", "significance"]);
    expect(result.event.translations?.zh?.summary).not.toMatch(/[一-鿿]/);
  });

  it("never throws when the provider fails", async () => {
    const result = await repairChineseFields(base, zhFail);
    expect(result.missing).toEqual(["title", "summary", "significance"]);
    expect(result.event).toBe(base);
  });

  it("does not call the model in offline mock mode", async () => {
    const result = await repairChineseFields(base, { id: "mock", complete: async () => "" });
    expect(result.missing).toEqual(["title", "summary", "significance"]);
  });

  it("accepts an English title when only the summary was missing", async () => {
    // missingChineseCardFields requires a CJK summary but not a CJK title
    // (proper names stay untranslated), so a summary-only gap is repaired
    // without demanding a new title.
    const summaryOnly: ResearchEvent = {
      ...base,
      translations: { zh: { title: "A new bound for Toeplitz operators", summary: "English leftover." } },
    };
    const result = await repairChineseFields(summaryOnly, zhOK);
    expect(result.missing).toEqual([]);
    expect(result.event.translations?.zh?.summary).toBe("论文证明了一个卷积界。");
    // title was NOT missing, so the model's title must not overwrite it
    expect(result.event.translations?.zh?.title).toBe("A new bound for Toeplitz operators");
  });
});
