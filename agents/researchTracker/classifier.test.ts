import { describe, expect, it } from "vitest";
import { classifyItem } from "./classifier";

it('does not treat human training or prompt journal decisions as evidence of AI research', () => {
  for (const abstract of ['Students are trained to draw geometry diagrams.', 'A geometry journal offers prompt evaluation of papers.']) {
    expect(classifyItem({id:'academic-old',title:'A mathematics article',abstract,source:'timothy-gowers-blog',
      sourceId:'event-news-search',sourceType:'blog',sourceTier:'S2'}).isAI4Math).toBe(false);
  }
});
import type { RawResearchItem } from "@/types";

const item = (title: string, abstract = "A language model proposes tactics."): RawResearchItem => ({
  id: "raw-test",
  title,
  abstract,
  url: "",
  source: "arXiv",
});

describe("classifyItem", () => {
  it('rejects generic operator formalization in image generation', () => {
    expect(classifyItem(item('TRACE-Bench: Multi-Reference Image Generation',
      'In this combinatorial setting, we formalize four operators for multi-reference prompts and evaluate image generation models.')).isAI4Math).toBe(false);
  });
  it.each(['not proof of safety', 'not a proof of safety', 'no proof of safety'])('does not count the disclaimer "%s" as a mathematical task', (disclaimer) => {
    expect(classifyItem(item('The Illusion of Evaluation: Agentic Product Evaluation',
      `Our reporting proposal is a reasoning aid, ${disclaimer}, for deployed AI agents.`)).isAI4Math).toBe(false);
  });
  it.each(['Autoformalization of mathematical statements', 'Formal mathematics with language models', 'Mathematical formalization with language models'])('keeps the explicit task %s', (title) => {
    expect(classifyItem(item(title,'A language model translates natural-language statements into machine-readable syntax.')).isAI4Math).toBe(true);
  });
  it('rejects connectome or document proofreading without a mathematical task', () => {
    for (const title of [
      'Rethinking Connectome Proofreading: An Evidence-Gathering Vision-Language Agent Surpasses Trained Detectors',
      'Language models for document proofreading',
    ]) {
      expect(classifyItem(item(title, 'A neural agent detects segmentation or spelling errors with machine learning.')).isAI4Math).toBe(false);
    }
    expect(classifyItem(item('AI proofreading of mathematical proofs', 'A language model checks formal proofs in Lean.')).isAI4Math).toBe(true);
  });
  it("accepts the Lean proof assistant", () => {
    for (const title of [
      "LeanDojo: Retrieval-Augmented Proving",
      "Lean4 Automation for Competition Problems",
      "Persistent Proof-Space Exploration in Lean 4",
    ]) {
      expect(classifyItem(item(title)).isAI4Math).toBe(true);
    }
  });

  it("rejects papers that only contain the English word lean", () => {
    for (const title of [
      "Leaner Transformers Can Easily Learn to Cluster",
      "LEAN: Loss-Engineered Modulation of Weight Sensitivity",
      "Detecting Anomalies with Machine Leaning Ensembles",
    ]) {
      expect(classifyItem(item(title, "neural networks")).isAI4Math).toBe(false);
    }
  });

  it("accepts autoformalization papers that name the task in the title", () => {
    expect(
      classifyItem(
        item(
          "An AI-Assisted Formalization of the Poincaré Conjecture",
          "We use a language model to formalize the proof."
        )
      ).isAI4Math
    ).toBe(true);
  });
});
