/**
 * LLM API interface (预留接口).
 *
 * The MVP never depends on a real API: the default provider is `mock`.
 * To wire a real model later, set:
 *
 *   LLM_PROVIDER=openai-compatible
 *   LLM_API_URL=https://api.openai.com/v1/chat/completions
 *   LLM_API_KEY=sk-...
 *   LLM_MODEL=gpt-4o-mini
 *
 * Any OpenAI-compatible chat-completions endpoint works.
 */
import { acquireLLMSlot, failLLMTask, LLMRequestError, logLLMCall, remainingLLMTime, withLLMBudget } from "./runtime";

/** Actual token counts returned by the API, when the endpoint reports them. */
export interface LLMUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface LLMCompleteOptions {
  system?: string;
  maxTokens?: number;
  /** Per-request timeout. The merged enrichment asks for a large JSON body and
   * needs longer than the default; small calls keep the 60s ceiling. */
  timeoutMs?: number;
  /** Native MiMo 2.6 endpoints support an explicit thinking mode. Other endpoints ignore this option. */
  thinking?: "enabled" | "disabled";
  /** Called once per completion with real usage. Optional: all callers stay compatible. */
  onUsage?: (usage: LLMUsage) => void;
}

export interface LLMProvider {
  id: string;
  complete(prompt: string, options?: LLMCompleteOptions): Promise<string>;
}

/**
 * Process-wide totals across every completion the provider performs.
 *
 * Callers that need per-phase numbers (a sync prints one line per source)
 * snapshot before and diff after; nothing else has to thread an onUsage
 * callback through the pipeline's many call sites.
 */
export interface LLMTotals {
  calls: number;
  failedCalls: number;
  /** Completions whose response carried a usage block. */
  reportedCalls: number;
  inputTokens: number;
  outputTokens: number;
}

let totals: LLMTotals = { calls: 0, failedCalls: 0, reportedCalls: 0, inputTokens: 0, outputTokens: 0 };

/** Record one completion's usage. Called by the real provider only. */
export function recordLLMUsage(usage: LLMUsage): void {
  totals.inputTokens += usage.inputTokens;
  totals.outputTokens += usage.outputTokens;
  if (usage.inputTokens > 0 || usage.outputTokens > 0) totals.reportedCalls += 1;
}

export function snapshotLLMTotals(): LLMTotals {
  return { ...totals };
}

/** Usage consumed since `before`. `reportedCalls` is the delta, not the grand total. */
export function diffLLMTotals(before: LLMTotals): LLMTotals {
  return {
    calls: totals.calls - before.calls,
    failedCalls: totals.failedCalls - before.failedCalls,
    reportedCalls: totals.reportedCalls - before.reportedCalls,
    inputTokens: totals.inputTokens - before.inputTokens,
    outputTokens: totals.outputTokens - before.outputTokens,
  };
}

/** Deterministic offline provider so the site runs with no API key. */
export class MockLLMProvider implements LLMProvider {
  id = "mock";

  async complete(prompt: string): Promise<string> {
    return `[mock-llm] ${prompt.slice(0, 240)}`;
  }
}

export interface RemoteLLMConfig {
  apiUrl: string;
  apiKey: string;
  model: string;
}

const cooldowns = new Map<string, { until: number; error: LLMRequestError }>();

/** Minimal OpenAI-compatible chat completions client (fetch based, no SDK). */
export class OpenAICompatibleProvider implements LLMProvider {
  id = "openai-compatible";

  constructor(private readonly config: RemoteLLMConfig) {}

  async complete(prompt: string, options?: LLMCompleteOptions): Promise<string> {
    return withLLMBudget("model-call", () => this.request(prompt, options));
  }

  private async request(prompt: string, options?: LLMCompleteOptions): Promise<string> {
    const { apiUrl, apiKey, model } = this.config;
    if (!apiUrl || !apiKey) {
      const error = new LLMRequestError("LLM_API_URL and LLM_API_KEY are required for the openai-compatible provider.");
      failLLMTask(error);
      throw error;
    }
    const messages = [];
    if (options?.system) messages.push({ role: "system", content: options.system });
    messages.push({ role: "user", content: prompt });

    const key = JSON.stringify([apiUrl, apiKey, model]);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const cooldown = cooldowns.get(key);
      if (cooldown && cooldown.until > performance.now()) {
        failLLMTask(cooldown.error);
        throw cooldown.error;
      }
      const queuedAt = performance.now();
      const release = await acquireLLMSlot();
      const startedAt = performance.now();
      let attempted = false;
      try {
        // A different concurrent request may have just paused this endpoint.
        const paused = cooldowns.get(key);
        if (paused && paused.until > performance.now()) throw paused.error;
        attempted = true;
        totals.calls += 1;
        const res = await fetch(apiUrl, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages,
            max_tokens: options?.maxTokens ?? 700,
            ...(options?.thinking && /^mimo-v2\.6-/i.test(model) &&
              /(^|\.)xiaomimimo\.com$/i.test(new URL(apiUrl).hostname)
              ? { thinking: { type: options.thinking } } : {}),
          }),
          // A stalled provider must not freeze a sync; summarize() falls back to
          // the deterministic abstract-based text when this aborts.
          signal: AbortSignal.timeout(Math.max(1, Math.ceil(Math.min(options?.timeoutMs ?? 60_000, remainingLLMTime())))),
        });
        if (!res.ok) {
          const retry = res.headers?.get("retry-after");
          const retryMs = retry && Number.isFinite(Number(retry)) ? Number(retry) * 1000 :
            retry ? Math.max(0, Date.parse(retry) - Date.now()) : 0;
          const detail = (await res.text()).split(apiKey).join('[redacted]');
          const error = new LLMRequestError(`LLM request failed: ${res.status} ${detail.slice(0, 300)}`,
            res.status, Number.isFinite(retryMs) ? retryMs : 0);
          if (res.status === 401 || res.status === 403 || res.status === 429) {
            cooldowns.set(key, { until: res.status === 429 ? performance.now() + Math.max(30_000, error.retryAfterMs) : Infinity, error });
          }
          throw error;
        }
        const data = (await res.json()) as {
          choices?: { finish_reason?: string; message?: { content?: string } }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number;
            completion_tokens_details?: { reasoning_tokens?: number } };
        };
        // Report real usage when the endpoint provides it. Never invent numbers:
        // absent usage is reported as zeros so the comparison script can flag it.
        const usage: LLMUsage = {
          inputTokens: data.usage?.prompt_tokens ?? 0,
          outputTokens: data.usage?.completion_tokens ?? 0,
        };
        recordLLMUsage(usage);
        options?.onUsage?.(usage);
        logLLMCall({ attempt: attempt + 1, model, queueMs: Math.round(startedAt - queuedAt),
          durationMs: Math.round(performance.now() - startedAt), outcome: "success", ...usage,
          maxTokens: options?.maxTokens ?? 700, finishReason: data.choices?.[0]?.finish_reason,
          contentChars: data.choices?.[0]?.message?.content?.length ?? 0,
          reasoningTokens: data.usage?.completion_tokens_details?.reasoning_tokens });
        return data.choices?.[0]?.message?.content ?? "";
      } catch (cause) {
        if (attempted) totals.failedCalls += 1;
        const error = cause instanceof LLMRequestError ? cause :
          new LLMRequestError(String((cause as Error)?.message ?? cause));
        logLLMCall({ attempt: attempt + 1, model, queueMs: Math.round(startedAt - queuedAt),
          durationMs: Math.round(performance.now() - startedAt), outcome: attempted ? "failed" : "deferred",
          status: error.status, errorType: (cause as Error)?.name ?? "Error" });
        const timeout = /timeout|abort/i.test(`${(cause as Error)?.name} ${error.message}`);
        if (attempt || timeout || (error.status !== undefined && error.status < 500)) {
          failLLMTask(error);
          throw error;
        }
      } finally { release(); }
      if (remainingLLMTime() <= 1000) {
        const error = new LLMRequestError("The model task has no time left for retry");
        failLLMTask(error);
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new LLMRequestError("Model request attempts exhausted");
  }
}

export function getLLMProvider(): LLMProvider {
  const kind = (process.env.LLM_PROVIDER ?? "mock").toLowerCase();
  if (kind === "openai-compatible") {
    return new OpenAICompatibleProvider({
      apiUrl: process.env.LLM_API_URL ?? "",
      apiKey: process.env.LLM_API_KEY ?? "",
      model: process.env.LLM_MODEL ?? "gpt-4o-mini",
    });
  }
  return new MockLLMProvider();
}
