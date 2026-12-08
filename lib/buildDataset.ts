import fs from "node:fs";
import path from "node:path";
import { SeedStore } from "@/lib/db/seedStore";
import { buildTopicStats } from "@/lib/db/shared";
import { localizeEvents } from "@/lib/i18n/localize";
import { facetsOf } from "@/lib/dimensions";
import { toListEvent } from "@/lib/staticData";
import { publishedEventIdBySlug, trackingSummaryBySlug } from "@/lib/tracking";
import { computeSourceStats } from "@/lib/sourceStats";
import { isEventRecord } from "@/lib/event-id";
import type { Lang } from "@/lib/i18n/dict";
import type { StaticDataset } from "@/types";
import { exportPublicDatabase } from '@/lib/db/exportPublic';
import { createHash } from 'node:crypto';

/**
 * Write the client dataset for both languages.
 *
 * A static export cannot answer a query, so every list surface (feed,
 * timeline, topic archive, search) filters this one file in the browser.
 */
const OUT_DIR = path.join(process.cwd(), "public", "data");

export interface DatasetSummary {
  lang: Lang;
  events: number;
  topics: number;
  kb: number;
}

export async function writeStaticData(): Promise<DatasetSummary[]> {
  const all = await new SeedStore().listEvents();
  const events = all.filter(isEventRecord);
  if (events.length === 0) {
    console.warn("[data] no events found — public/data will be empty");
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const eventIds = publishedEventIdBySlug(all);
  const summaries = trackingSummaryBySlug(all);
  const datasets = (["zh", "en"] as const satisfies readonly Lang[]).map((lang) => {
    const localized = localizeEvents(events, lang);
    const dataset: StaticDataset = {
      generatedAt: new Date().toISOString(),
      events: localized.map((event, i) =>
        toListEvent(
          event,
          eventIds.get(event.slug),
          facetsOf(events[i]),
          summaries.get(event.slug)!
        )
      ),
      topics: buildTopicStats(localized),
      sourceStats: computeSourceStats(all),
    };
    return {lang, dataset};
  });
  // Explicit legacy mode exists for migration comparisons and offline golden fixtures.
  if (process.env.RADAR_STORAGE === 'json') {
    for (const {lang,dataset} of datasets) fs.writeFileSync(path.join(OUT_DIR, `${lang}.json`), JSON.stringify(dataset), 'utf8');
  } else exportPublicDatabase(datasets, OUT_DIR, createHash('sha256').update(JSON.stringify([...all].sort((a,b) => a.slug.localeCompare(b.slug)))).digest('hex'));
  return datasets.map(({lang, dataset}) => ({
      lang,
      events: dataset.events.length,
      topics: dataset.topics.length,
      kb: Math.round(Buffer.byteLength(JSON.stringify(dataset)) / 1024),
  }));
}
