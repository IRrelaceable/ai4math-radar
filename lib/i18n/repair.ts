import type { ResearchEvent } from "@/types";
import { getLLMProvider, type LLMProvider } from "@/lib/llm/provider";
import { translateToChinese } from "@/agents/researchTracker/summarizer";
import { missingChineseCardFields } from "./quality";
import { withLLMBudget } from "@/lib/llm/runtime";
import { EVENT_ZH } from "@/data/i18n/events";

/** Include existing editorial translations before scanning legacy records. */
export function chineseGaps(event: ResearchEvent): ZhRepairResult {
  const stored = event.translations?.zh;
  const zh = stored?.title || stored?.summary ? stored : EVENT_ZH[event.slug];
  const candidate = zh ? { ...event, translations: { ...event.translations, zh } } : event;
  return { event: candidate, missing: missingChineseCardFields(candidate) };
}

export interface ZhRepairResult {
  event: ResearchEvent;
  /** Card fields still missing after the repair attempt. Empty = ready to publish. */
  missing: string[];
}

/**
 * Fill the missing Chinese card fields of ONE event with one translation call.
 *
 * The old ingest gate checked the whole batch and threw when any event was
 * incomplete, so a single dropped translation failed the source, persisted
 * nothing, and re-spent the enrichment on the next run. This helper narrows
 * the retry to the fields that are actually missing: a good existing
 * translation is kept, only the gaps are refilled, and the caller decides
 * whether to publish the event or hold it for the next run.
 *
 * Never throws: a provider failure returns the event unchanged with its
 * missing fields, which is exactly what the pending queue needs to see.
 */
export async function repairChineseFields(
  event: ResearchEvent,
  provider: LLMProvider = getLLMProvider(),
  budgetMs = 180_000
): Promise<ZhRepairResult> {
  const before = missingChineseCardFields(event);
  if (before.length === 0) return { event, missing: [] };
  // Offline demo mode cannot translate; report the gap without a pointless call.
  if (provider.id === "mock") return { event, missing: before };

  try {
    const zh = await withLLMBudget(`translate:${event.slug}`, () => translateToChinese(
      { title: event.title, summary: event.summary, significance: event.significance },
      provider, before
    ), budgetMs);
    // translateToChinese returns {} unless BOTH title and summary came back;
    // a partial reply leaves the event exactly as it was.
    if (before.some((field) => !zh[field as "title" | "summary" | "significance"])) return { event, missing: before };

    const existing = event.translations?.zh;
    const repaired: ResearchEvent = {
      ...event,
      translations: {
        ...event.translations,
        zh: {
          ...existing,
          title: before.includes("title") ? zh.title : existing?.title,
          summary: before.includes("summary") ? zh.summary : existing?.summary,
          significance: before.includes("significance") ? zh.significance ?? existing?.significance : existing?.significance,
        },
      },
    };
    return { event: repaired, missing: missingChineseCardFields(repaired) };
  } catch (error) {
    console.warn(`[zh] translation repair failed for ${event.slug}: ${String(error)}`);
    return { event, missing: before };
  }
}
