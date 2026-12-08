// Minimal offline reconstructions of the linked sources. The last paper is
// a synthetic counterexample with an intentionally non-public identifier.
export const history = "https://github.com/openai/math/blob/main/history.md";
export const historyRaw = "https://raw.githubusercontent.com/openai/math/main/history.md";
export const report = "https://retractionwatch.com/2026/10/08/openai-withdraws-preprints-722-manuscripts-unsolved-math-problems/";
const reportTitle = "OpenAI withdraws three preprints after releasing 722 math manuscripts";
export const ahm = "https://www.ahmath.org/statements";
export const auditPin = "https://github.com/openai/NavierStokesAndEuler/tree/f9e8bc5b38b6e212696e8a30e3e91517af887bbd";
export const deepseekRepo = "https://github.com/deepseek-ai/DeepSeek-Prover";
export const alphaNotice = "AHM Statement on the Announced Proof of the Riemann Hypothesis";
export const releaseNotice = "AHM Statement on OpenAI’s October 6 Release of Mathematical Documents";
export const unsupportedAudit = "2609.00000";

export function statementUrl(heading: string) {
  return `${ahm}#:~:text=${encodeURIComponent(heading)}`;
}

const navierQuery = '((ti:"navier stokes" OR abs:"navier stokes") AND abs:openai)';
const deepseekQuery = 'ti:"deepseek prover"';
const papers = [
  {
    query: navierQuery, id: "2610.08144", date: "2026-10-06", author: "Alexander Bastounis",
    revision: undefined,
    title: "Navier-Stokes lost in translation: Why Lean verification of AI autoformalisation does not guarantee correct natural language proofs",
    summary: "We examine OpenAI's claimed Navier-Stokes result. We show that the formalised Lean proof does not correspond to the NL proof of blow-up of solutions to the Navier-Stokes equations.",
    html: `<article><p>The Lean code compared here is available at <a href="${auditPin}">the cited commit</a>.</p></article>`,
  },
  {
    query: navierQuery, id: unsupportedAudit, date: "2026-09-28", author: "Fixture author",
    revision: undefined,
    title: "Reference-only test case: Formal theorem proving benchmarks for Navier–Stokes",
    summary: "We use the OpenAI Navier-Stokes Lean repository as a benchmark and did not audit its proof.",
    html: `<article><p>Benchmark input <a href="${auditPin}">OpenAI repository</a>.</p></article>`,
  },
  ...[
    { id: "2504.21801", version: "2", date: "2025-04-30", revision: "2025-07-18", author: "Z.Z. Ren",
      title: "Advancing Formal Mathematical Reasoning via Reinforcement Learning for Subgoal Decomposition",
      summary: "We introduce DeepSeek-Prover-V2 for formal theorem proving in Lean 4. We train it to break proofs into smaller goals." },
    { id: "2408.08152", version: "1.5", date: "2024-08-15", author: "Huajian Xin",
      title: "Harnessing Proof Assistant Feedback for Reinforcement Learning and Monte-Carlo Tree Search",
      summary: "We introduce DeepSeek-Prover-V1.5, training a Lean 4 theorem prover with feedback from the proof assistant." },
  ].map(({ version, title, ...paper }) => ({
    ...paper, query: deepseekQuery, title: `DeepSeek-Prover-V${version}: ${title}`,
    html: `<article><a href="${deepseekRepo}-V${version}">Authors’ repository</a><div class="ltx_abstract">Abstract</div></article>`,
  })),
];

const pages = new Map([
  ...papers.map(({ id, html, revision }) => [`https://arxiv.org/html/${id}v${revision ? 2 : 1}`, html] as const),
  [historyRaw, "## October 7, 2026\n\nOpenAI withdrew three manuscripts and revised fourteen others. The collection now has 719 manuscripts."],
  [history, "<html><head><title>OpenAI mathematics repository history</title></head></html>"],
  ["https://retractionwatch.com/feed/", `<rss><channel>
    <item><title>${reportTitle}</title><link>${report}</link>
    <pubDate>Thu, 08 Oct 2026 12:00:00 GMT</pubDate>
    <description>Three preprints were withdrawn from OpenAI's October math release.</description></item>
    <item><title>An unrelated medical retraction</title></item>
    </channel></rss>`],
  [report, `<html><head><meta property="og:title" content="${reportTitle}">
    <meta property="article:published_time" content="2026-10-08T00:00:00Z"></head><body><article>
    <p>OpenAI announced the withdrawal of three math manuscripts in its <a href="${history}">official changelog</a>.</p>
    <p>The company also revised fourteen other manuscripts, including repairs to proofs and changes to mathematical statements.</p>
    <p>Its separate <a href="https://openai.com/index/navier-stokes-solution/">Navier–Stokes announcement</a> provides background.</p>
    </article></body></html>`],
  [ahm, `<main>
    <h4>${alphaNotice}</h4><p>Today, November 20, 2026, a mathematician at Anthropic announced a Lean proof of the Riemann Hypothesis.</p>
    <p>AHM discusses accountability and the scope of that claim.</p>
    <h4>${releaseNotice}</h4><p>Yesterday, on October 6th, 2026, OpenAI released a collection of mathematical documents.</p>
    <p>AHM comments on the release and the responsibilities of its publisher.</p>
    </main>`],
]);

export async function fetchCoverageFixture(input: string): Promise<Response> {
  const url = new URL(input);
  if (url.origin === "https://export.arxiv.org" && url.pathname === "/api/query") {
    const query = url.searchParams.get("search_query") ?? "";
    const results = papers.filter((paper) => query.includes(paper.query));
    return new Response(`<feed>${results.map(({ id, title, date, revision, summary, author }) => `<entry>
      <id>http://arxiv.org/abs/${id}v${revision ? 2 : 1}</id><title>${title}</title>
      <published>${date}T12:00:00Z</published><updated>${revision ?? date}T12:00:00Z</updated>
      <summary>${summary}</summary><author><name>${author}</name></author></entry>`).join("")}</feed>`);
  }
  const page = pages.get(input);
  return page ? new Response(page) : new Response(null, { status: 404 });
}
