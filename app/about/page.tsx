import Link from "next/link";
import { SourceRegistry } from "@/components/sources/SourceRegistry";
import { PageParticles } from "@/components/ui/PageParticles";
import { loadSourceOverview } from "@/lib/db/sourceStatus";
import { getLang } from "@/lib/i18n/server";
import { pagesDict } from "@/lib/i18n/dict.pages";
import { EVENT_TYPES } from "@/types";

export async function generateMetadata() {
  const m = pagesDict[getLang()].meta.about;
  return { title: m.title, description: m.desc };
}

export default function AboutPage() {
  const lang = getLang();
  const p = pagesDict[lang].about;
  const s = pagesDict[lang].sources;
  const { boards } = loadSourceOverview();
  const chapters = [
    { number: "01", title: p.recordTitle, href: "#records" },
    { number: "02", title: p.modulesTitle, href: "#modules" },
    { number: "03", title: p.trustTitle, href: "#trust" },
    { number: "04", title: s.title, href: "#sources" },
  ];

  return (
    <div className="container-page pb-14 pt-8 sm:pt-12 lg:pb-20">
      <header className="pb-8 lg:pb-10">
        <div className="max-w-3xl">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="mono-label text-accent-700">AI4Math / {p.hubIntroTitle}</div>
            <PageParticles />
          </div>
          <h1 className="h-display max-w-2xl">{p.title}</h1>
          <p className="mt-5 max-w-2xl text-[16px] leading-[1.85] text-ink-600">
            {p.introA}
            <strong className="font-semibold text-ink-900">{p.introStrong}</strong>
            {p.introB}
          </p>
          <Link href="/latest" className="mt-7 inline-flex items-center gap-2 border-b border-accent-300 pb-1 text-sm font-medium text-accent-700 transition-colors hover:border-accent-700">
            {p.linkLatest}<span aria-hidden="true">↗</span>
          </Link>
        </div>

      </header>

      <nav aria-label={p.tocLabel} className="grid grid-cols-2 border-y border-ink-300 sm:grid-cols-4">
          {chapters.map((chapter) => (
            <a key={chapter.href} href={chapter.href} className="group flex min-h-14 items-center gap-3 px-3 py-4 text-[13px] transition-colors hover:bg-ink-100/60 hover:text-accent-700 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-600 sm:px-5 sm:text-sm">
              <span className="font-mono text-[11px] text-ink-400">{chapter.number}</span>
              <span>
                <span className="block text-sm font-medium text-ink-900 group-hover:text-accent-700">{chapter.title}</span>
              </span>
              <span className="ml-auto text-ink-400 group-hover:text-accent-700" aria-hidden="true">↓</span>
            </a>
          ))}
      </nav>

      <section id="records" className="scroll-mt-24 border-b border-ink-200 py-8 sm:py-10">
        <div>
          <h2 className="h-section flex items-baseline gap-3"><span className="font-mono text-xs text-accent-700">01</span>{p.recordTitle}</h2>
          <p className="mt-3 text-sm leading-relaxed text-ink-600">{p.recordBody}</p>
        </div>
        <ol className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          {p.classes.map((cls, index) => (
            <li key={cls.name} className="min-w-0 border-t-2 bg-sheet px-5 pb-5 pt-4" style={{ borderTopColor: "var(--type-ink)" }} data-type={EVENT_TYPES[index]}>
              <h3 className="text-[14px] font-semibold text-ink-900">{cls.name}</h3>
              <p className="mt-2 text-[13px] leading-[1.8] text-ink-600">{cls.desc}</p>
            </li>
          ))}
        </ol>
      </section>

      <section id="modules" className="scroll-mt-24 border-b border-ink-200 py-8 sm:py-10">
        <div>
          <h2 className="h-section flex items-baseline gap-3"><span className="font-mono text-xs text-accent-700">02</span>{p.modulesTitle}</h2>
          <p className="mt-3 text-sm leading-relaxed text-ink-600">{p.modulesBody}</p>
        </div>
        <ol className="mt-6 grid gap-x-10 sm:grid-cols-2">
          {p.modules.map((mod, index) => (
            <li key={mod.name} className="min-w-0 border-t border-ink-200 py-5">
              <div className="flex items-baseline gap-3">
                <span className="font-mono text-[11px] text-ink-400">{String(index + 1).padStart(2, "0")}</span>
                <h3 className="text-[15px] font-semibold text-ink-900">
                  {mod.href ? <Link href={mod.href} className="link-quiet inline-flex items-center gap-3">{mod.name}<span aria-hidden="true">↗</span></Link> : mod.name}
                </h3>
              </div>
              <p className="ml-7 mt-2 text-[13px] leading-[1.8] text-ink-600">{mod.desc}</p>
            </li>
          ))}
        </ol>
      </section>

      <section id="trust" className="scroll-mt-24 border-b border-ink-200 py-8 sm:py-10">
        <div>
          <h2 className="h-section flex items-baseline gap-3"><span className="font-mono text-xs text-accent-700">03</span>{p.trustTitle}</h2>
        </div>
        <div className="mt-6 grid gap-px overflow-hidden rounded-md border border-ink-200 bg-ink-200 sm:grid-cols-2">
          {[
            { code: "E0–E3", title: pagesDict[lang].methodology.legendEvidence, body: p.evidenceIntro, href: "/methodology#evidence" },
            { code: "S0–S4", title: pagesDict[lang].methodology.legendTier, body: p.sourceIntro, href: "/methodology#tier" },
          ].map((item) => (
            <Link key={item.code} href={item.href} className="group bg-sheet p-5 transition-colors hover:bg-ink-50 focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-600 sm:p-6">
              <div className="flex items-center gap-3">
                <span className="rounded border border-ink-300 px-2 py-1 font-mono text-xs text-ink-700">{item.code}</span>
                <h3 className="text-sm font-semibold">{item.title}</h3>
                <span className="ml-auto text-ink-400 group-hover:text-accent-700" aria-hidden="true">↗</span>
              </div>
              <p className="mt-3 text-sm leading-[1.8] text-ink-600">{item.body}</p>
            </Link>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs leading-relaxed text-ink-500">
          <p>{p.hubLabels}</p>
          <Link href="/methodology" className="link-quiet">{p.linkMethodology} →</Link>
        </div>
      </section>

      <section id="sources" className="scroll-mt-24 pt-8 sm:pt-10">
        <div className="pb-6">
          <div>
            <h2 className="h-section flex items-baseline gap-3"><span className="font-mono text-xs text-accent-700">04</span>{s.title}</h2>
          </div>
          <p className="mt-3 max-w-3xl text-sm leading-[1.8] text-ink-600">{s.subtitle}</p>
        </div>
        <SourceRegistry boards={boards} labels={s} />
      </section>
    </div>
  );
}
