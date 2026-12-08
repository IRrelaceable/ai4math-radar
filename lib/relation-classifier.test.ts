/**
 * Step-2 relation classifier tests. Covers the four acceptance cases from the
 * 722 Event line plus the two P1 false-merge regressions from step-1 review.
 * All assertions use the deterministic rule layer (mock provider), so they run
 * offline and prove no LLM is needed for the certain cases.
 */
import { describe, it, expect } from "vitest";
import { classifyRelation, decisionToLink, type RelationKind } from "@/lib/relation-classifier";
import { SeedStore } from "@/lib/db/seedStore";
import type { LLMProvider } from "@/lib/llm/provider";
import type { EventCandidate } from "@/lib/event-id";
import { eventIdOf } from "@/lib/event-id";
import type { ResearchEvent } from "@/types";

let cache: ResearchEvent[] | null = null;
async function all(): Promise<ResearchEvent[]> {
  if (!cache) cache = await new SeedStore().listEvents();
  return cache;
}
function bySlug(rows: ResearchEvent[], slug: string): ResearchEvent {
  const e = rows.find((x) => x.slug === slug);
  if (!e) throw new Error(`fixture missing: ${slug}`);
  return e;
}

const CANON = "openai-math-manuscript-collection-release";
const RELEASE = "openai-math-first-corrections-722-to-719";
const WATCH = "watch-openai-math-history-96c4bb80a9f96ff7";
const MECHALIGN = "mechalign-evaluating-semantic-alignment-at-the-project-level-in-mathematical-formalization";
const NAVIER = "navier-stokes-lost-in-translation-lean-mismatch";
const XENA = "and-the-proof-is-checked-in-lean";
const TURING = "turing-agent-agentic-formal-verification-for-mathematical-research";
const SHARING = "sharing-ai-progress-in-mathematics";
const WORKING = "working-with-academic-communities-to-build-scientific-understanding";

function candidate(event: ResearchEvent, signals: string[] = [], score = 0.8): EventCandidate {
  return { event, score, entityOverlap: 0, peopleOverlap: 0, keywordOverlap: 0, signals };
}

it('publishes a new work citing several results without selecting a single parent event', async () => {
  const root = bySlug(await all(), CANON);
  const a = { ...root, id: 'first-context', slug: 'first-context', sourceType: 'arxiv' as const,
    sourceUrl: 'https://arxiv.org/abs/2610.98001', paperUrl: 'https://arxiv.org/abs/2610.98001', githubUrl: undefined,
    title: 'First reference work', lab: undefined, authors: ['Original team'], entities: {}, relatedWorks: [], tracking: undefined };
  const b = { ...a, id: 'second-context', slug: 'second-context', title: 'Second reference work',
    sourceUrl: 'https://arxiv.org/abs/2610.98002', paperUrl: 'https://arxiv.org/abs/2610.98002' };
  const incoming = { ...a, id: 'own-work', slug: 'own-work', sourceUrl: 'https://arxiv.org/abs/2611.98003',
    title: 'A new mathematical discovery system', summary: 'We introduce a new language-model system.', authors: ['Independent team'],
    relatedWorks: [a,b].map(x=>({title:x.title,url:x.sourceUrl,relation:'related' as const})) };
  const candidates = [candidate(a,['arXiv:2610.98001']),candidate(b,['arXiv:2610.98002'])];
  const decision = await classifyRelation(incoming,candidates,{rulesOnly:true});
  expect(decision).toMatchObject({kind:'independent',relation:'independent'});
  expect(decision.ambiguous).not.toBe(true);
  const audit = { ...incoming, sourceTier: 'S0' as const, significance: '', reading: {status:'read' as const,format:'html' as const,url:incoming.sourceUrl,
    capturedAt:'2026-11-30T00:00:00Z',totalCharacters:300,capturedCharacters:300,scope:'selected-sections' as const,
    truncated:false,sections:[],selectedText:'',citations:[a,b].map(x=>({url:x.sourceUrl,
      context:'We independently audit the original study and found a mismatch in Lemma 4.'}))} };
  const disputed = await classifyRelation(audit,candidates,{rulesOnly:true});
  expect(disputed.ambiguous).toBe(true);
});

it.each([
  'We certify our generated specifications. Earlier approaches include LeanEuclid for semantic consistency.',
  'We systematically verify the coding scheme for argument annotation. A survey discusses GPT-f as a background theorem prover.',
  'We adopt a multi-stage audit protocol from DeepSeek-Prover-V2. We verify our newly generated proof attempts.',
  'Theorems are sourced from Mathlib4 for our training dataset. We verify each generated completion before adding it.',
  'We verify generated answers with our new DTV method, using autoformalization techniques from Draft-Sketch-Prove.',
])('does not treat checking our own outputs near a citation as an audit of the cited work: %s',async context=>{
  const root={...bySlug(await all(),CANON),id:'background-citation',slug:'background-citation',title:'Mathlib4 background theorem library',
    sourceUrl:'https://arxiv.org/abs/2601.98001',paperUrl:'https://arxiv.org/abs/2601.98001',githubUrl:undefined,tracking:undefined};
  const fresh={...root,id:'own-citation-study',slug:'own-citation-study',title:'A new proof generation method',summary:'We introduce a separate method.',
    sourceUrl:'https://arxiv.org/abs/2611.98002',paperUrl:'https://arxiv.org/abs/2611.98002',sourceType:'arxiv' as const,sourceTier:'S0' as const,
    reading:{status:'read' as const,format:'html' as const,url:'https://arxiv.org/abs/2611.98002',capturedAt:'2026-12-08T00:00:00Z',
      totalCharacters:context.length,capturedCharacters:context.length,scope:'selected-sections' as const,truncated:false,sections:[],selectedText:context,
      citations:[{url:root.sourceUrl,context}]}};
  const decision=await classifyRelation(fresh,[candidate(root,['arXiv:2601.98001'])],{rulesOnly:true});
  expect(decision.relation).not.toBe('same-event');
});

it('keeps an evidenced audit ahead of incidental citations after its body has been captured',async()=>{
  const rows=await all();
  const original=bySlug(rows,'openai-navier-stokes-finite-time-blow-up');
  const audit=bySlug(rows,NAVIER);
  const background={...original,id:'background-notice',slug:'background-notice',sourceType:'arxiv' as const,
    sourceUrl:'https://arxiv.org/abs/2601.99001',paperUrl:'https://arxiv.org/abs/2601.99001',githubUrl:undefined,tracking:undefined};
  const incoming={...audit,slug:'fresh-audit-with-body',tracking:undefined,
    relatedWorks:[...audit.relatedWorks,{title:'Background notice',url:background.sourceUrl,relation:'related' as const}],
    reading:{status:'read' as const,format:'html' as const,url:audit.sourceUrl,capturedAt:'2026-12-08T00:00:00Z',
      totalCharacters:100,capturedCharacters:100,scope:'selected-sections' as const,truncated:false,sections:[],citations:[],selectedText:''}};
  const decision=await classifyRelation(incoming,[candidate(background,['arXiv:2601.99001']),candidate(original,['repo:openai/navierstokesandeuler'])],{rulesOnly:true});
  expect(decision).toMatchObject({kind:'verification',relation:'same-event',targetEventId:eventIdOf(original)});
});

it('does not attach the Navier audit to a different release by the same organization',async()=>{
  const rows=await all();
  const incoming={...bySlug(rows,NAVIER),slug:'fresh-navier-wrong-parent',tracking:undefined};
  const decision=await classifyRelation(incoming,[candidate(bySlug(rows,CANON),['arXiv:2610.08144'])],{rulesOnly:true});
  expect(decision.relation).not.toBe('same-event');
});

it('prefers an author-announced numbered release to a cited background method',async()=>{
  const rows=await all();
  const original=bySlug(rows,'ai-scientist-automated-open-ended-discovery');
  const next=bySlug(rows,'ai-scientist-v2-workshop-level-agentic-tree-search');
  const background=bySlug(rows,'aide-ai-driven-exploration-space-of-code');
  const incoming={...next,slug:'fresh-version-with-background',tracking:undefined,
    relatedWorks:[{title:background.title,url:background.sourceUrl,relation:'related' as const}],
    reading:{status:'read' as const,format:'html' as const,url:next.sourceUrl,capturedAt:'2026-12-08T00:00:00Z',
      totalCharacters:200,capturedCharacters:200,scope:'selected-sections' as const,truncated:false,sections:[],selectedText:'',
      citations:[{url:next.githubUrl!,context:'We introduce The AI Scientist-v2 and open-source its codebase.'}]}};
  const decision=await classifyRelation(incoming,[candidate(background,['arXiv:2502.13138']),candidate(original)],{rulesOnly:true});
  expect(decision).toMatchObject({kind:'followup',relation:'same-event',targetEventId:eventIdOf(original)});
});

describe("relation classifier — 722 acceptance cases", () => {
  it('keeps a distinct discovery announcement separate from the prior release whose process it cites', async () => {
    const rows = await all();
    const record = bySlug(rows, WORKING);
    const decision = await classifyRelation({ ...record, slug: 'fresh-three-discoveries', tracking: undefined,
      summary: 'We are announcing three new discoveries in mathematics, computer science, and physics. We follow the release strategy of OpenAI’s October 6, 2026 release.',
    }, [candidate(bySlug(rows, CANON), ['repo:openai/math', 'collection:github.com/openai/math'])], { rulesOnly: true });
    expect(decision.relation).toBe('related-event');
    expect(decision.updateKind).toBe('initial');
  });

  it('uses the publisher’s explicit repository announcement instead of a background article citation', async () => {
    const rows = await all();
    const record = bySlug(rows, SHARING);
    const root = bySlug(rows, CANON);
    const navier = bySlug(rows, 'openai-navier-stokes-finite-time-blow-up');
    const decision = await classifyRelation({ ...record, slug: 'fresh-announcement', tracking: undefined,
      summary: 'We’re releasing a broad range of new mathematical results produced by an internal frontier model.',
      relatedWorks: [ { title: 'View on GitHub', url: root.sourceUrl, relation: 'related' },
        { title: 'Earlier result', url: navier.sourceUrl, relation: 'related' } ],
    }, [candidate(root, ['repo:openai/math']), candidate(navier, [`url:${navier.sourceUrl}`])], { rulesOnly: true });
    expect(decision).toMatchObject({ kind: 'report', targetEventId: eventIdOf(root) });
  });
  it.each([
    [RELEASE, "followup", "correction"],
    [WATCH, "followup", "correction"],
  ])("repository correction (%s) is a correction Update on the release", async (slug, kind, updateKind) => {
    const rows = await all();
    const e = bySlug(rows, slug);
    const d = await classifyRelation(
      { ...e, slug: `__t_${slug}`, tracking: undefined },
      [candidate(bySlug(rows, CANON), ["repo:openai/math"])]
    );
    expect(d.kind).toBe<RelationKind>(kind as RelationKind);
    expect(d.updateKind).toBe(updateKind);
    expect(d.relation).toBe("same-event");
    expect(d.decidedBy).toBe("rule");
  });

  it("keeps an S3 report that quotes a verification remark as coverage, not an audit", async () => {
    const rows = await all();
    const record = bySlug(rows, "openai-withdraws-three-preprints-a-day-after-releasing-722-manuscripts-on-unsolved-math-problems");
    const root = bySlug(rows, CANON);
    const decision = await classifyRelation({ ...record, slug: "test-s3-report", tracking: undefined,
      summary: 'Retraction Watch reports three withdrawals from OpenAI’s 722 manuscripts. “OpenAI should have announced the manuscripts that were lean verified first,” Townsend told us.',
      relatedWorks: [{ title: "Repository", url: "https://github.com/openai/math", relation: "related" }],
    }, [candidate(root, ["repo:openai/math", "collection:github.com/openai/math"])], { rulesOnly: true });
    expect(decision).toMatchObject({ kind: "report", relation: "same-event", targetEventId: eventIdOf(root) });
  });

  it("does not turn a correction to a different repository into a release update", async () => {
    const rows = await all();
    const correction = bySlug(rows, WATCH);
    const otherRepo = {
      ...correction,
      slug: "other-repository-correction",
      sourceUrl: "https://github.com/another-lab/math/blob/main/history.md",
      tracking: undefined,
    };
    const decision = await classifyRelation(otherRepo, [candidate(bySlug(rows, CANON), ["repo:openai/math"])]);
    expect(decision.relation).toBe("independent");
  });

  it.each([MECHALIGN, NAVIER])("independent audit (%s) is a verification Update", async (slug) => {
    const rows = await all();
    const e = bySlug(rows, slug);
    const sig = slug === MECHALIGN ? ["alias:openai math"] : ["repo:openai/navierstokesandeuler", "prior-artifact"];
    const d = await classifyRelation(
      { ...e, slug: `__t_${slug}`, tracking: undefined },
      [candidate(bySlug(rows, slug === NAVIER ? 'openai-navier-stokes-finite-time-blow-up' : CANON), sig)]
    );
    expect(d.kind).toBe<RelationKind>("verification");
    expect(d.relation).toBe("same-event");
    expect(d.decidedBy).toBe("rule");
  });

  it("formal verification of tasks from the named October collection is a verification Update", async () => {
    const rows = await all();
    const e = bySlug(rows, TURING);
    const d = await classifyRelation(
      { ...e, slug: `__t_${TURING}`, tracking: undefined },
      [candidate(bySlug(rows, CANON), ["collection:github.com/openai/math"])],
      { rulesOnly: true }
    );
    expect(d.kind).toBe<RelationKind>("verification");
    expect(d.updateKind).toBe("verification");
    expect(d.relation).toBe("same-event");
    expect(d.decidedBy).toBe("rule");
  });

  it("Xena methodological post is RELATED, never a verification", async () => {
    const rows = await all();
    const e = bySlug(rows, XENA);
    const d = await classifyRelation(
      { ...e, slug: `__t_${XENA}`, tracking: undefined },
      [candidate(bySlug(rows, CANON), ["alias:openai math"])]
    );
    expect(d.kind).toBe<RelationKind>("related");
    expect(d.relation).toBe("related-event");
    expect(d.decidedBy).toBe("rule");
  });

  it("same-day publisher announcement is REPORT (source only, no Update)", async () => {
    const rows = await all();
    const e = bySlug(rows, SHARING);
    const d = await classifyRelation(
      { ...e, slug: `__t_${SHARING}`, tracking: undefined },
      [candidate(bySlug(rows, CANON), ["host:openai.com"])]
    );
    expect(d.kind).toBe<RelationKind>("report");
    expect(d.updateKind).toBe("report");
    expect(d.relation).toBe("same-event");
  });

  it("later publisher announcement adding results is a FOLLOW-UP", async () => {
    const rows = await all();
    const e = bySlug(rows, WORKING);
    const d = await classifyRelation(
      { ...e, slug: `__t_${WORKING}`, tracking: undefined,
        summary: 'Two new mathematical manuscripts were added to the public repository. The collection now includes additional formal proofs.' },
      [candidate(bySlug(rows, CANON), ["host:openai.com"])]
    );
    expect(d.kind).toBe<RelationKind>("followup");
    expect(d.updateKind).toBe("followup");
  });

  it("retains evidence and a human-readable reason", async () => {
    const rows = await all();
    const e = bySlug(rows, MECHALIGN);
    const d = await classifyRelation(
      { ...e, slug: `__t_${MECHALIGN}`, tracking: undefined },
      [candidate(bySlug(rows, CANON), ["alias:openai math"])]
    );
    expect(d.evidence.length).toBeGreaterThan(0);
    expect(d.evidence.some((x) => x.startsWith("cue:"))).toBe(true);
    expect(d.reason.length).toBeGreaterThan(10);
    expect(d.matchedToSlug).toBe(CANON);
  });
});

describe("relation classifier — P1 false-merge regressions", () => {
  it("a paper using openai/math as one of six datasets stays independent", async () => {
    const rows = await all();
    const canon = bySlug(rows, CANON);
    const comparator: ResearchEvent = {
      ...bySlug(rows, MECHALIGN),
      id: "evt_false_cmp",
      slug: "six-datasets-comparator",
      title: "A unified benchmark over six theorem-proving corpora",
      summary:
        "We evaluate provers across six datasets: minif2f, fimo, proofnet, lean-workbook, " +
        "openai/math and mathlib. The comparison studies pass rates and reports aggregate scores.",
      paperUrl: "https://arxiv.org/abs/2611.00001",
      sourceUrl: "https://arxiv.org/abs/2611.00001",
      entities: { institutions: ["Acme University"] },
      significance: "",
      tracking: undefined,
    };
    const d = await classifyRelation(comparator, [candidate(canon, ["alias:openai math"])]);
    expect(d.kind).toBe<RelationKind>("independent");
    expect(d.relation).toBe("independent");
  });

  it("generic check/evaluation words do not fabricate a verification", async () => {
    const rows = await all();
    const canon = bySlug(rows, CANON);
    const survey: ResearchEvent = {
      ...bySlug(rows, MECHALIGN),
      id: "evt_false_survey",
      slug: "generic-evaluation-survey",
      title: "A survey of evaluation methods for formal proof assistants",
      summary:
        "We check and compare evaluation metrics and evaluation harnesses across proof " +
        "assistants. This is a general methods survey about no particular release.",
      paperUrl: "https://arxiv.org/abs/2611.00002",
      sourceUrl: "https://arxiv.org/abs/2611.00002",
      entities: {},
      significance: "",
      tracking: undefined,
    };
    const d = await classifyRelation(survey, [candidate(canon, ["repo:openai/math"])]);
    expect(d.kind).not.toBe<RelationKind>("verification");
    expect(d.decidedBy).not.toBe("llm"); // no model call; mock provider unused
  });

  it("no candidates yields a conservative independent decision", async () => {
    const rows = await all();
    const e = bySlug(rows, NAVIER);
    const d = await classifyRelation({ ...e, slug: "__t_none", tracking: undefined }, []);
    expect(d.kind).toBe<RelationKind>("independent");
    expect(d.decidedBy).toBe("default");
  });
});

describe("relation classifier — named-release reference (rule 7)", () => {
  it("a prose reference with no related cue still earns a related edge", async () => {
    const rows = await all();
    // trust-but-verify names the release only as background ("more than 700
    // manuscripts") — no commentary cue fires, but the audited collection
    // alias proves the record talks ABOUT this Event.
    const e = bySlug(rows, "trust-but-verify-audit-and-attribute-a-human-in-the-loop-framework-for-checking-ai-produced-research-results");
    const d = await classifyRelation(
      { ...e, slug: "__t_named_release", tracking: undefined },
      [candidate(bySlug(rows, CANON), ["collection:github.com/openai/math"])]
    );
    expect(d.kind).toBe<RelationKind>("related");
    expect(d.relation).toBe("related-event");
    expect(d.decidedBy).toBe("rule");
    expect(d.targetEventId).toBe(eventIdOf(bySlug(rows, CANON)));
  });

  it("keeps a record WITHOUT the collection alias independent", async () => {
    const rows = await all();
    const neutral: ResearchEvent = {
      ...bySlug(rows, MECHALIGN),
      id: "evt_no_alias",
      slug: "no-alias-standalone",
      title: "A study of proof-search heuristics",
      summary: "We study heuristic search over Lean tactics and report aggregate scores.",
      paperUrl: "https://arxiv.org/abs/2611.00031",
      sourceUrl: "https://arxiv.org/abs/2611.00031",
      significance: "",
      tracking: undefined,
    };
    // Weak host overlap alone must not promote a standalone record.
    const d = await classifyRelation(neutral, [candidate(bySlug(rows, CANON), ["host:openai.com"])]);
    expect(d.kind).toBe<RelationKind>("independent");
    expect(d.relation).toBe("independent");
  });

  it("still lets an earlier same-event rule win over the named-release fallback", async () => {
    const rows = await all();
    // The correction carries the collection alias too, but rule 1 (publisher
    // correction) runs first and must produce the correction Update.
    const e = bySlug(rows, RELEASE);
    const d = await classifyRelation(
      { ...e, slug: "__t_order", tracking: undefined },
      [candidate(bySlug(rows, CANON), ["repo:openai/math", "collection:github.com/openai/math"])]
    );
    expect(d.kind).toBe<RelationKind>("followup");
    expect(d.updateKind).toBe("correction");
    expect(d.relation).toBe("same-event");
  });
});

describe("decisionToLink writes a valid EventLink shape", () => {
  it("maps a same-event verification to a same-event link with evidence in the reason", async () => {
    const rows = await all();
    const e = bySlug(rows, NAVIER);
    const d = await classifyRelation(
      { ...e, slug: "__t_link", tracking: undefined },
      [candidate(bySlug(rows, 'openai-navier-stokes-finite-time-blow-up'), ["repo:openai/navierstokesandeuler", "prior-artifact"])]
    );
    const link = decisionToLink(d, e);
    expect(link.relation).toBe("same-event");
    expect(link.eventId).toBeTruthy();
    expect(link.reason).toContain("[cue:");
    expect(link.matchedBy).toBe("heuristic");
  });

  it("maps a related decision to a related-event edge, not a merge", async () => {
    const rows = await all();
    const e = bySlug(rows, XENA);
    const d = await classifyRelation(
      { ...e, slug: "__t_rel", tracking: undefined },
      [candidate(bySlug(rows, CANON), ["alias:openai math"])]
    );
    const link = decisionToLink(d, e);
    expect(link.relation).toBe("related-event");
    expect(link.relatedTo?.kind).toBe("related");
  });

  it("uses a type-valid matchedBy for the default independent branch", async () => {
    const rows = await all();
    const e = bySlug(rows, NAVIER);
    const d = await classifyRelation({ ...e, slug: "__t_default", tracking: undefined }, []);
    expect(d.decidedBy).toBe("default");
    const link = decisionToLink(d, e);
    // "default" is not in EventLink["matchedBy"]; a standalone record is a seed.
    expect(["seed", "heuristic", "llm", "curated"]).toContain(link.matchedBy);
    expect(link.matchedBy).toBe("seed");
    expect(link.relation).toBe("independent");
  });
});

describe("relation classifier — subject-binding P1 regressions (same domain / same dataset)", () => {
  it("an unrelated OpenAI voice-product launch is NOT a followup of the 722 release", async () => {
    const rows = await all();
    const canon = bySlug(rows, CANON);
    const voice: ResearchEvent = {
      ...bySlug(rows, WORKING),
      id: "evt_voice_launch",
      slug: "openai-voice-mode-launch",
      date: "2026-11-01",
      title: "OpenAI announces a new voice mode with realtime speech",
      summary:
        "OpenAI released a voice assistant with improved realtime speech and audio. " +
        "The product adds natural conversation to the consumer app.",
      sourceUrl: "https://openai.com/index/introducing-voice-mode",
      sourceType: "news",
      entities: { institutions: ["OpenAI"] },
      significance: "",
      tracking: undefined,
    };
    // host + publisher + generic "released/announces" cue used to fire rule 3.
    const d = await classifyRelation(voice, [candidate(canon, ["host:openai.com"])]);
    expect(d.kind).toBe<RelationKind>("independent");
    expect(d.relation).toBe("independent");
    expect(d.decidedBy).not.toBe("rule");
  });

  it("a compiler paper using openai/math as one eval dataset is NOT a verification", async () => {
    const rows = await all();
    const canon = bySlug(rows, CANON);
    const compiler: ResearchEvent = {
      ...bySlug(rows, MECHALIGN),
      id: "evt_compiler_eval",
      slug: "bounded-compiler-repair-eval",
      title: "Bounded Compiler-Guided Repair in Lean 4",
      summary:
        "We reproduce and fix failing proof steps with a compiler-guided repair model. " +
        "Evaluation on six datasets (minif2f, fimo, proofnet, lean-workbook, openai/math, mathlib) " +
        "reports aggregate pass rates.",
      paperUrl: "https://arxiv.org/abs/2611.00009",
      sourceUrl: "https://arxiv.org/abs/2611.00009",
      entities: { institutions: ["Acme University"] },
      significance: "",
      tracking: undefined,
    };
    const d = await classifyRelation(compiler, [candidate(canon, ["alias:openai math"])]);
    expect(d.kind).toBe<RelationKind>("independent");
    expect(d.relation).toBe("independent");
  });
});

describe("relation classifier — evidence-sentence gate (same-day / denied audit)", () => {
  it("an unrelated voice launch ON RELEASE DAY is not added as a 722 source", async () => {
    const rows = await all();
    const canon = bySlug(rows, CANON);
    const voice: ResearchEvent = {
      ...bySlug(rows, WORKING),
      id: "evt_neg_voice_sameday",
      slug: "neg-voice-sameday",
      date: canon.date,
      title: "OpenAI announces a new voice mode with realtime speech",
      summary:
        "OpenAI released a voice assistant with improved realtime speech and audio. " +
        "The product adds natural conversation to the consumer app.",
      sourceUrl: "https://openai.com/index/introducing-voice-mode",
      sourceType: "news",
      entities: { institutions: ["OpenAI"] },
      significance: "",
      tracking: undefined,
    };
    const d = await classifyRelation(voice, [candidate(canon, ["host:openai.com"])]);
    expect(d.kind).toBe<RelationKind>("independent");
    expect(d.relation).toBe("independent");
    expect(d.evidenceQuote).toBeUndefined();
  });

  it("a paper stating the corpus is input only and was NOT audited stays independent", async () => {
    const rows = await all();
    const canon = bySlug(rows, CANON);
    const denied: ResearchEvent = {
      ...bySlug(rows, MECHALIGN),
      id: "evt_neg_denied_audit",
      slug: "neg-corpus-input-only",
      date: "2026-11-03",
      title: "Bounded Compiler-Guided Repair in Lean 4",
      summary:
        "We evaluate only our own repair system. The corpus is used only as input to our model; " +
        "we did not audit it. Evaluation on six datasets including openai/math reports aggregate pass rates.",
      paperUrl: "https://arxiv.org/abs/2611.00010",
      sourceUrl: "https://arxiv.org/abs/2611.00010",
      entities: { institutions: ["Acme University"] },
      significance: "",
      tracking: undefined,
    };
    const d = await classifyRelation(denied, [candidate(canon, ["alias:openai math"])]);
    expect(d.kind).toBe<RelationKind>("independent");
    expect(d.relation).toBe("independent");
    expect(d.evidenceQuote).toBeUndefined();
  });

  it("every same-event decision carries one original sentence binding action to result", async () => {
    const rows = await all();
    const canon = bySlug(rows, CANON);
    const cases: [string, string[], string][] = [
      [RELEASE, ["repo:openai/math"], "history.md"],
      [WATCH, ["repo:openai/math"], "repository log"],
      [MECHALIGN, ["alias:openai math"], "manuscript"],
      [NAVIER, ["repo:openai/navierstokesandeuler", "prior-artifact"], "natural-language proof"],
      [SHARING, ["host:openai.com"], "results on open problems in mathematics"],
    ];
    for (const [slug, signals, fragment] of cases) {
      const e = bySlug(rows, slug);
      const d = await classifyRelation(
        { ...e, slug: `__q_${slug}`, tracking: undefined },
        [candidate(slug === NAVIER ? bySlug(rows,'openai-navier-stokes-finite-time-blow-up') : canon, signals)]
      );
      expect(d.relation, slug).toBe("same-event");
      expect(d.evidenceQuote, slug).toBeTruthy();
      expect(d.evidenceQuote, slug).toContain(fragment);
      expect(d.evidence.some((x) => x.startsWith("quote:")), slug).toBe(true);
    }
  });

  it("does not accept an LLM same-event label without a quoted original sentence", async () => {
    const rows = await all();
    const canon = bySlug(rows, CANON);
    const neutral: ResearchEvent = {
      ...bySlug(rows, MECHALIGN),
      id: "evt_llm_no_quote",
      slug: "llm-no-quote",
      title: "A study of proof-search heuristics",
      summary: "We study heuristic search over Lean tactics and report aggregate scores.",
      significance: "",
      tracking: undefined,
    };
    const provider: LLMProvider = { id: "test-llm", complete: async () => "FOLLOWUP" };
    const d = await classifyRelation(neutral, [candidate(canon, ["alias:openai math"])], { provider });
    expect(d.kind).toBe<RelationKind>("independent");
    expect(d.decidedBy).toBe("default");
  });

  it("writes the evidence sentence into the resulting link reason", async () => {
    const rows = await all();
    const e = bySlug(rows, WATCH);
    const d = await classifyRelation(
      { ...e, slug: "__q_link", tracking: undefined },
      [candidate(bySlug(rows, CANON), ["repo:openai/math"])]
    );
    expect(d.evidenceQuote).toBeTruthy();
    const link = decisionToLink(d, e);
    expect(link.reason).toContain(`quote:${d.evidenceQuote}`);
  });
});

describe("relation classifier — strict LLM label parsing", () => {
  const answering = (reply: string): LLMProvider => ({ id: "test-llm", complete: async () => reply });

  it("does not read a hedged 'FOLLOWUP is not justified' as a FOLLOWUP", async () => {
    const rows = await all();
    const canon = bySlug(rows, CANON);
    const neutral: ResearchEvent = {
      ...bySlug(rows, MECHALIGN),
      id: "evt_neutral_llm",
      slug: "neutral-llm-input",
      title: "A study of proof-search heuristics",
      summary: "We study heuristic search over Lean tactics.",
      significance: "",
      tracking: undefined,
    };
    const d = await classifyRelation(neutral, [candidate(canon, ["alias:openai math"])], {
      provider: answering("FOLLOWUP is not justified"),
    });
    expect(d.kind).toBe<RelationKind>("independent");
    expect(d.decidedBy).toBe("default");
  });

  it("accepts an exact label (with a trailing period)", async () => {
    const rows = await all();
    const canon = bySlug(rows, CANON);
    const neutral: ResearchEvent = {
      ...bySlug(rows, MECHALIGN),
      id: "evt_exact_llm",
      slug: "exact-llm-input",
      title: "A study of proof-search heuristics",
      summary: "We study heuristic search over Lean tactics.",
      significance: "",
      tracking: undefined,
    };
    const d = await classifyRelation(neutral, [candidate(canon, ["alias:openai math"])], {
      provider: answering("RELATED."),
    });
    expect(d.kind).toBe<RelationKind>("related");
    expect(d.decidedBy).toBe("llm");
  });
});

it.each([false, true])('keeps MechAlign collection binding ahead of a quoted verification of an incidental target (reversed=%s)', async reversed => {
  const rows = await all();
  const original = bySlug(rows, CANON);
  const background = bySlug(rows, 'claude-fermats-last-theorem-lean-formalization');
  const incoming = {
    ...bySlug(rows, MECHALIGN), slug: 'mechalign-competing-verifications', tracking: undefined,
    summary: 'We conduct an independent semantic alignment review of 201 main results from 173 OpenAI Math projects. ' +
      'Our benchmark also includes https://github.com/anthropics/fermats-last-theorem.',
    significance: '', reading: undefined,
  };
  const candidates = [
    candidate(original, ['repo:openai/math', 'collection:github.com/openai/math']),
    candidate(background, ['repo:anthropics/fermats-last-theorem']),
  ];
  // Both candidates pass the quote gate; the named collection must still
  // distinguish the audited target from an incidental benchmark reference.
  for (const item of candidates) {
    expect(await classifyRelation(incoming, [item], { rulesOnly: true })).toMatchObject({
      kind: 'verification', evidenceQuote: expect.any(String),
    });
  }
  const decision = await classifyRelation(incoming, reversed ? [...candidates].reverse() : candidates, { rulesOnly: true });
  expect(decision).toMatchObject({
    kind: 'verification', relation: 'same-event', targetEventId: eventIdOf(original),
  });
  expect(decision.ambiguous).not.toBe(true);
});

it("distinguishes a Lean limitation from an author's refusal to review a release", async () => {
  const rows = await all();
  const original = bySlug(rows, CANON);
  const incoming = {
    ...bySlug(rows, MECHALIGN), slug: "mechalign-raw-abstract", tracking: undefined,
    summary: "Lean verifies a stated proposition, but does not check whether it expresses the manuscript. " +
      "We conduct an independent semantic alignment review of 201 main results from 173 OpenAI Math projects.",
    significance: "",
  };
  const candidates = [candidate(original, ["repo:openai/math"])];
  expect((await classifyRelation(incoming, candidates, { rulesOnly: true })).kind).toBe("verification");
  expect((await classifyRelation({
    ...incoming, summary: incoming.summary + " We did not audit the corpus."
  }, candidates, { rulesOnly: true })).kind).not.toBe("verification");
});
