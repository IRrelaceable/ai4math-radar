import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenAICompatibleProvider } from "./provider";
import { withLLMBudget } from "./runtime";

function stubFetch(body: unknown, ok = true) {
  const fn = vi.fn(async () => ({
    ok,
    status: ok ? 200 : 500,
    text: async () => JSON.stringify(body),
    json: async () => body,
  }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

it('redacts a credential echoed by an API error before it can enter retry storage', async () => {
  const secret = 'fixture-key-never-store-this';
  vi.stubGlobal('fetch', vi.fn(async () => new Response(`Invalid API key: ${secret}`, {status: 401})));
  const provider = new OpenAICompatibleProvider({apiUrl: 'https://mask.example/chat', apiKey: secret, model: 'redaction-fixture'});
  await expect(provider.complete('fixture')).rejects.toThrow('Invalid API key: [redacted]');
});

it.each([
  ['https://token-plan-cn.xiaomimimo.com/v1/chat/completions', 'mimo-v2.6-flash', true],
  ['https://api.xiaomimimo.com/v1/chat/completions', 'mimo-v2.6-pro', true],
  ['https://example.test/v1/chat/completions', 'mimo-v2.6-flash', false],
  ['https://api.xiaomimimo.com/v1/chat/completions', 'other-model', false],
])('scopes thinking controls to supported native endpoints: %s %s', async (apiUrl, model, supported) => {
  let sent: Record<string, unknown> = {};
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    sent = JSON.parse(init.body);
    return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
  }));
  await new OpenAICompatibleProvider({ apiUrl, apiKey: 'test-only', model }).complete('extract', { thinking: 'disabled' });
  expect(sent.thinking).toEqual(supported ? { type: 'disabled' } : undefined);
});

describe("OpenAICompatibleProvider usage", () => {
  const config = { apiUrl: "https://example.test/v1/chat", apiKey: "k", model: "m" };

  it("reports real input/output tokens when the endpoint returns usage", async () => {
    stubFetch({
      choices: [{ message: { content: "ok" } }],
      usage: { prompt_tokens: 1234, completion_tokens: 56 },
    });
    const seen: { inputTokens: number; outputTokens: number }[] = [];
    const out = await new OpenAICompatibleProvider(config).complete("hi", {
      onUsage: (u) => seen.push(u),
    });
    expect(out).toBe("ok");
    expect(seen).toEqual([{ inputTokens: 1234, outputTokens: 56 }]);
  });

  it("reports zeros rather than invented counts when usage is absent", async () => {
    stubFetch({ choices: [{ message: { content: "ok" } }] });
    const seen: unknown[] = [];
    await new OpenAICompatibleProvider(config).complete("hi", {
      onUsage: (u) => seen.push(u),
    });
    expect(seen).toEqual([{ inputTokens: 0, outputTokens: 0 }]);
  });

  it("does not break callers that pass no callback", async () => {
    stubFetch({
      choices: [{ message: { content: "ok" } }],
      usage: { prompt_tokens: 10, completion_tokens: 2 },
    });
    const out = await new OpenAICompatibleProvider(config).complete("hi");
    expect(out).toBe("ok");
  });
});

it.each([401, 429])("pauses further requests after HTTP %s", async (status) => {
  const request = vi.fn(async () => new Response("Unavailable", {
    status, headers: { "Retry-After": "120" },
  }));
  vi.stubGlobal("fetch", request);
  const provider = new OpenAICompatibleProvider({ apiUrl: `https://example.test/${status}`, apiKey: "fixture", model: "fixture" });
  await expect(provider.complete("one")).rejects.toMatchObject({ status });
  await expect(provider.complete("two")).rejects.toMatchObject({ status });
  expect(request).toHaveBeenCalledTimes(1);
});

it("bounds an individual request by its task's remaining budget", async () => {
  const request = vi.fn(async (_url, options) => {
    const signal = options.signal as AbortSignal;
    await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  });
  vi.stubGlobal("fetch", request);
  const provider = new OpenAICompatibleProvider({ apiUrl: "https://example.test/budget", apiKey: "fixture", model: "fixture" });
  await expect(withLLMBudget("short", () => provider.complete("one", { timeoutMs: 60_000 }), 25)).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1);
});

it("limits concurrent requests globally across provider instances", async () => {
  let active = 0;
  let peak = 0;
  vi.stubGlobal("fetch", vi.fn(async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }));
  }));
  await Promise.all(Array.from({ length: 9 }, (_, i) =>
    new OpenAICompatibleProvider({ apiUrl: "https://example.test/concurrent", apiKey: "fixture", model: String(i) }).complete("one")));
  expect(peak).toBe(4);
});
