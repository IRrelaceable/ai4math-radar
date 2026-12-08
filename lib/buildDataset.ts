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
  for (const {lang,dataset} of datasets) {
    const target=path.join(OUT_DIR,`${lang}.json`),temporary=`${target}.tmp`;
    fs.writeFileSync(temporary,JSON.stringify(dataset),'utf8');fs.renameSync(temporary,target);
  }
  // Retire generated browser-SQLite assets; never inspect the private master.
  for(const name of fs.readdirSync(OUT_DIR))if(name==='current.txt'||/^site-[a-f0-9]{20}\.sqlite(?:\.gz)?$/.test(name))fs.rmSync(path.join(OUT_DIR,name),{force:true});
  for(const name of ['sql-wasm.js','sql-wasm.wasm','LICENSE.txt'])fs.rmSync(path.resolve('public/sqlite',name),{force:true});
  return datasets.map(({lang, dataset}) => ({
      lang,
      events: dataset.events.length,
      topics: dataset.topics.length,
      kb: Math.round(Buffer.byteLength(JSON.stringify(dataset)) / 1024),
  }));
}
