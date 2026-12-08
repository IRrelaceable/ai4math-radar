import Link from "next/link";
import { PageParticles } from "@/components/ui/PageParticles";
import {
  AI_ROLE_LEVELS,
  EVIDENCE_LEVELS,
  EVENT_TYPES,
  PUBLICATION_STATUSES,
  SOURCE_TIERS,
} from "@/types";
import { getLang, t } from "@/lib/i18n/server";
import { pagesDict } from "@/lib/i18n/dict.pages";

export async function generateMetadata() {
  const m = pagesDict[getLang()].meta.methodology;
  return { title: m.title, description: m.desc };
}

type Marker = "evidence" | "tier" | "type" | "direction" | "text";

type Entry = {
  key: string;
  code?: string;
  term?: string;
  text: string;
  marker: Marker;
};

/**
 * A reader-facing glossary. It only explains the marks a reader sees on the
 * feed, on cards and on detail pages. How those marks are derived, how the
 * ingest pipeline works and our editorial policy are operator concerns and
 * are deliberately not part of the public site.
 */
export default function GlossaryPage() {
  const lang = getLang();
  const d = t(lang);
  const m = pagesDict[lang].methodology;

  const groups: { id: string; title: string; entries: Entry[] }[] = [
    {
      id: "evidence",
      title: m.legendEvidence,
      entries: EVIDENCE_LEVELS.map((s) => ({
        key: s,
        code: s,
        text: m.evidenceDesc[s],
        marker: "evidence" as const,
      })),
    },
    {
      id: "tier",
      title: m.legendTier,
      entries: SOURCE_TIERS.map((s) => ({
        key: s,
        code: s,
        text: m.tierDesc[s],
        marker: "tier" as const,
      })),
    },
    {
      id: "event-type",
      title: m.legendType,
      entries: EVENT_TYPES.map((s) => ({
        key: s,
        code: s,
        term: d.trust.type[s],
        text: m.typeDesc[s],
        marker: "type" as const,
      })),
    },
    {
      id: "publication",
      title: m.legendPublication,
      entries: PUBLICATION_STATUSES.map((s) => ({
        key: s,
        term: d.trust.publication[s],
        text: m.publicationDesc[s],
        marker: "text" as const,
      })),
    },
    {
      id: "ai-role",
      title: m.legendAiRole,
      entries: AI_ROLE_LEVELS.map((s) => ({
        key: s,
        term: d.trust.aiRole[s],
        text: m.aiRoleDesc[s],
        marker: "text" as const,
      })),
    },
    {
      id: "direction",
      title: m.legendDirection,
      entries: (["ai4math", "math4ai", "both"] as const).map((s) => ({
        key: s,
        code: s,
        term: m.directionLabels[s],
        text: m.directionDesc[s],
        marker: "direction" as const,
      })),
    },
    {
      id: "dimensions",
      title: m.legendDimensions,
      entries: (["cap", "math"] as const).map((s) => ({
        key: s,
        term: m.dimensionLabels[s],
        text: m.dimensionDesc[s],
        marker: "text" as const,
      })),
    },
  ];

  return (
    <div className="container-page pb-14 pt-8 sm:pt-12 lg:pb-20">
      <header className="max-w-3xl">
        <div className="mb-2 flex items-center justify-between gap-3">
          <div className="mono-label">{m.label}</div>
          <PageParticles />
        </div>
        <h1 className="h-display">{m.title}</h1>
        <p className="lede mt-4">{m.intro}</p>
      </header>

      <p className="mt-6 max-w-4xl border-l-2 border-accent-300 bg-sheet px-5 py-4 text-[13px] leading-[1.85] text-ink-600">
        {m.note}
      </p>

        <div className="mt-9 grid items-start gap-8 lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-14">
          <nav aria-label={pagesDict[lang].about.tocLabel} className="border-y border-ink-200 py-3 lg:sticky lg:top-24">
            <div className="mono-label mb-3 px-2">{pagesDict[lang].about.tocLabel}</div>
            <ol className="grid grid-cols-2 gap-x-3 lg:grid-cols-1">
              {groups.map((group, index) => (
                <li key={group.id}>
                  <a href={`#${group.id}`} className="flex items-baseline gap-3 px-2 py-2 text-[13px] leading-relaxed text-ink-600 transition-colors hover:bg-ink-100/60 hover:text-accent-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-600">
                    <span className="shrink-0 font-mono text-[10px] text-ink-400">{String(index + 1).padStart(2, "0")}</span>{group.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
          <div className="min-w-0 max-w-4xl">
            {groups.map((group, index) => <Legend key={group.id} {...group} number={String(index + 1).padStart(2, "0")} />)}

            <section id="direction-note" className="mt-8 border-t border-ink-100 pt-5">
              <p className="text-sm leading-relaxed text-ink-500">{m.directionHint}</p>
              <p className="mt-3 text-sm leading-relaxed text-ink-500">{m.dimensionHint}</p>
            </section>

            <nav className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-ink-100 pt-6 text-sm">
              <span className="mono-label">{m.seeAlso}</span>
              <Link href="/about#sources" className="link-quiet">{m.linkSources} →</Link>
              <Link href="/latest" className="link-quiet">{m.linkLatest} →</Link>
            </nav>
          </div>
        </div>
    </div>
  );
}

function Legend({ id, number, title, entries }: { id: string; number: string; title: string; entries: Entry[] }) {
  return (
    <section id={id} className="mb-9 scroll-mt-24">
      <h2 className="mb-1 flex items-baseline gap-3 border-b border-ink-300 pb-4 text-xl font-semibold tracking-tight"><span className="font-mono text-xs font-medium text-accent-700">{number}</span>{title}</h2>
      <dl className="divide-y divide-ink-100">
        {entries.map((entry) => (
          <div
            key={entry.key}
            className={`grid gap-x-6 gap-y-2 py-4 ${entry.term ? "sm:grid-cols-[10rem_minmax(0,1fr)]" : "grid-cols-[3rem_minmax(0,1fr)]"}`}
          >
            <dt className="flex items-start gap-2 text-[13px] font-medium leading-relaxed text-ink-800">
              <GlossaryMarker entry={entry} />
              {entry.term && <span>{entry.term}</span>}
            </dt>
            <dd className="text-[13px] leading-[1.85] text-ink-600">{definitionBody(entry)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Remove a repeated term only when it is already displayed in the term column. */
function definitionBody(entry: Entry): string {
  if (!entry.term || entry.marker === "direction") return entry.text;
  return entry.text.replace(/^[^—]+(?:——| — )/, "");
}

/** The same visual code the reader sees in the feed, so the glossary doubles as a legend. */
function GlossaryMarker({ entry }: { entry: Entry }) {
  switch (entry.marker) {
    case "evidence":
      return (
        <span className="trust-code trust-evidence" data-level={entry.code}>
          <span className="font-medium text-ink-800">{entry.code}</span>
        </span>
      );
    case "tier":
      return (
        <span className="trust-tier" data-level={entry.code}>
          {entry.code}
        </span>
      );
    case "type":
      return <span className="type-bar h-3.5" data-type={entry.code} aria-hidden="true" />;
    case "direction":
      return <span className="direction-dot" data-direction={entry.code} aria-hidden="true" />;
    default:
      return null;
  }
}
