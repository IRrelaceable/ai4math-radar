import { PageParticles } from "@/components/ui/PageParticles";
import { LabArchive, type RelatedEvent } from "@/components/labs/LabArchive";
import { LAB_ARCHIVE } from "@/data/lab-archive/records";
import { getStore } from "@/lib/db";
import { getLang, t } from "@/lib/i18n/server";
import { pagesDict } from "@/lib/i18n/dict.pages";
import { localizeEvents } from "@/lib/i18n/localize";

/** Public mathematical archive and source results for the future comparison. */
export function generateMetadata() {
  const m = pagesDict[getLang()].meta.tasks;
  return { title: m.title, description: m.desc };
}

/** Path-level URL identity, matching SeedStore.mergeEvents' dedupe key. */
function sourceKey(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.replace(/\/+$/, "");
    if (!pathname) return undefined;
    return `${parsed.hostname.replace(/^www\./, "")}${pathname}${parsed.search}`.toLowerCase();
  } catch {
    return undefined;
  }
}

/** Map archive records to published events citing the same source artifact. */
function linkRelated(
  events: { slug: string; title: string; sourceUrl: string }[]
): Record<string, RelatedEvent[]> {
  const byUrl = new Map<string, RelatedEvent>();
  for (const event of events) {
    const key = sourceKey(event.sourceUrl);
    if (key && !byUrl.has(key)) byUrl.set(key, { slug: event.slug, title: event.title });
  }
  const result: Record<string, RelatedEvent[]> = {};
  for (const record of LAB_ARCHIVE) {
    const seen = new Set<string>();
    const hits: RelatedEvent[] = [];
    for (const source of record.sources) {
      const event = byUrl.get(sourceKey(source.url) ?? "");
      if (event && !seen.has(event.slug)) {
        seen.add(event.slug);
        hits.push(event);
      }
    }
    result[record.id] = hits;
  }
  return result;
}

export default async function MathArchivePage() {
  const lang = getLang();
  const p = pagesDict[lang];
  const d = t(lang).detail;
  const localized = localizeEvents(await getStore().listEvents(), lang);
  const related = linkRelated(localized.map(({ slug, title, sourceUrl }) => ({ slug, title, sourceUrl })));

  return (
    <div className="labs-page">
      <header className="labs-hero">
        <div className="container-page labs-hero-inner">
          <div className="labs-hero-copy">
            <div className="flex items-center justify-between gap-3">
              <div className="labs-hero-kicker">
                <span className="labs-signal" /> AI4M / {lang === "zh" ? "数学档案" : "MATH ARCHIVE"}
              </div>
              <PageParticles />
            </div>
            <h1>{p.tasks.title}</h1>
            <p>{p.tasks.sub}</p>
            <div className="labs-hero-foot">
              <span>OPENAI · ANTHROPIC · DEEPMIND</span>
              <span>{lang === "zh" ? "时间线 · 原始来源" : "TIMELINE · SOURCES"}</span>
            </div>
          </div>
          <div className="labs-hero-figure" aria-label={lang === "zh" ? `共 ${LAB_ARCHIVE.length} 条时间线记录` : `${LAB_ARCHIVE.length} timeline records`}>
            <span className="labs-figure-number">{LAB_ARCHIVE.length}</span>
            <span className="labs-figure-caption">{lang === "zh" ? "条时间线记录" : "TIMELINE RECORDS"}</span>
          </div>
        </div>
      </header>
      <div className="container-page labs-content">
        <LabArchive
          lang={lang}
          labels={p.tasks.archive}
          related={related}
          discussion={{
            title: d.discussion,
            pending: d.discussionPending,
            hint: d.discussionHint,
            placeholder: d.discussionPlaceholder,
            button: d.discussionButton,
          }}
        />
      </div>
    </div>
  );
}
