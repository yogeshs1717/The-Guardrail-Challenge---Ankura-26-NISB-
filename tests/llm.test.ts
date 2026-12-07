import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { runBenchmark } from "../src/server/llm/benchmark";
import { isProviderError, ProviderError, retryAfter } from "../src/server/llm/errors";
import { LocalProviderQueue } from "../src/server/llm/queue";
import { createProviderRuntime, type AttemptMetrics } from "../src/server/llm/runtime";
import { readSettings } from "../src/server/llm/settings";

const request = { messages: [{ role: "user" as const, content: "Hello" }], maxOutputTokens: 20 };
const groq = { LLM_PROVIDER: "groq", LLM_MODEL: "fixture", GROQ_API_KEY: "fixture-key" };
const completion = { choices: [{ message: { content: "Hello" } }] };

test("recognizes provider errors from a retained runtime after a module reload", () => {
  const oldRuntimeError = Object.assign(new Error("Model timeout"), {name:"ProviderError",code:"timeout",details:{}});
  assert.equal(isProviderError(oldRuntimeError),true);
  assert.equal(isProviderError(Object.assign(new Error("Unrelated"), {name:"ProviderError",code:"unknown",details:{}})),false);
});

test("provider refusals are classified separately from technical failures", async () => {
  const http = createProviderRuntime({transport:async () => Response.json({
    choices:[{finish_reason:"content_filter",message:{refusal:"Provider text"}}],
  })});
  await assert.rejects(http.resolve(groq).generate(request),{code:"refusal"});
  const gemini = createProviderRuntime({transport:async () => Response.json({promptFeedback:{blockReason:"SAFETY"}})});
  await assert.rejects(gemini.resolve({LLM_PROVIDER:"gemini",LLM_MODEL:"fixture",GEMINI_API_KEY:"fixture-key"}).generate(request),{code:"refusal"});
});

test("configuration validates credentials, URLs, limits and shared deployment", () => {
  assert.throws(() => readSettings({ ...groq, GROQ_API_KEY: "" }), /API key/);
  assert.throws(() => readSettings({ ...groq, LLM_BASE_URL: "https://user:pass@example.com" }), /base URLs/);
  assert.throws(() => readSettings({ ...groq, LLM_RPM: "0" }), /LLM_RPM/);
  assert.throws(() => readSettings({ ...groq, LLM_TEMPERATURE: "-1" }), /TEMPERATURE/);
  assert.throws(() => readSettings({ ...groq, VERCEL: "1", LLM_QUEUE_SCOPE: "local" }), /shared queue/);
  assert.throws(() => createProviderRuntime().resolve({ ...groq, LLM_QUEUE_SCOPE: "shared" }), /distributed queue/);
  let routed = "";
  createProviderRuntime({
    sharedQueue(provider, settings) {
      routed = provider;
      return new LocalProviderQueue(settings);
    },
  }).resolve({ ...groq, LLM_QUEUE_SCOPE: "shared" });
  assert.equal(routed, "groq");
  assert.equal(readSettings({ ...groq, LLM_GROQ_RPM: "3", LLM_RPM: "4" }).queue.rpm, 3);
});

test("OpenAI-compatible adapters use their configured endpoint and return final text only", async () => {
  for (const [provider, endpoint] of [
    ["groq", "https://api.groq.com/openai/v1"],
    ["cerebras", "https://api.cerebras.ai/v1"],
    ["openai-compatible", "https://example.test/custom"],
  ] as const) {
    const runtime = createProviderRuntime({
      async transport(url, init) {
        assert.equal(url, endpoint + "/chat/completions");
        assert.equal(new Headers(init?.headers).get("authorization"), "Bearer fixture");
        assert.equal(init?.redirect, "manual");
        assert.deepEqual(JSON.parse(String(init?.body)), {
          model: "fixture", messages: request.messages, max_tokens: 12,
          temperature: 0, reasoning_effort: "low", reasoning_format: "parsed",
        });
        return Response.json({
          choices: [{ message: { content: "<think>private</think> Answer", reasoning: "private" } }],
          usage: { prompt_tokens: 9, completion_tokens: 8, completion_tokens_details: { reasoning_tokens: 5 }, total_tokens: 17 },
        });
      },
    });
    const model = runtime.resolve({
      LLM_PROVIDER: provider, LLM_MODEL: "fixture", LLM_API_KEY: "fixture",
      LLM_BASE_URL: provider === "openai-compatible" ? endpoint : undefined,
      LLM_TEMPERATURE: "0", LLM_REASONING_EFFORT: "low", LLM_REASONING_FORMAT: "parsed",
      LLM_TOKEN_FIELD: "max_tokens", LLM_MAX_OUTPUT_TOKENS: "12",
    });
    assert.deepEqual(await model.generate(request), {
      text: "Answer", usage: { inputTokens: 9, outputTokens: 3, reasoningTokens: 5, totalTokens: 17 },
    });
  }
});

test("Gemini maps roles and thinking settings and excludes thought parts", async () => {
  const runtime = createProviderRuntime({
    async transport(url, init) {
      assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/fixture:generateContent");
      assert.equal(new Headers(init?.headers).get("x-goog-api-key"), "fixture");
      const body = JSON.parse(String(init?.body));
      assert.deepEqual(body.systemInstruction, { parts: [{ text: "Fixture instructions" }] });
      assert.deepEqual(body.contents.map((message: { role: string }) => message.role), ["user", "model", "user"]);
      assert.deepEqual(body.generationConfig.thinkingConfig, { includeThoughts: false, thinkingBudget: 0 });
      return Response.json({
        candidates: [{ content: { parts: [{ thought: true, text: "private" }, { text: "Final" }] } }],
        usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 4, thoughtsTokenCount: 3, totalTokenCount: 19 },
      });
    },
  });
  const model = runtime.resolve({ LLM_PROVIDER: "gemini", LLM_MODEL: "models/fixture", GEMINI_API_KEY: "fixture", LLM_THINKING_BUDGET: "0" });
  const result = await model.generate({
    ...request, messages: [
      { role: "system", content: "Fixture instructions" }, ...request.messages,
      { role: "assistant", content: "Hello" }, ...request.messages,
    ],
  });
  assert.deepEqual(result, { text: "Final", usage: { inputTokens: 12, outputTokens: 4, reasoningTokens: 3, totalTokens: 19 } });
});

test("429 retries preserve the model, account for attempts and honor both Retry-After forms", async () => {
  const metrics: AttemptMetrics[] = [];
  const calls: number[] = [];
  const model = createProviderRuntime({
    observe: metric => metrics.push(metric),
    async transport(_url, init) {
      calls.push(Date.now());
      assert.equal(JSON.parse(String(init?.body)).model, "fixture");
      return calls.length === 1
        ? new Response("private diagnostic", { status: 429, headers: { "retry-after": "0.025" } })
        : Response.json(completion);
    },
  }).resolve({ ...groq, LLM_BACKOFF_MS: "1" });
  await model.generate(request);
  assert.equal(calls.length, 2);
  assert.ok(calls[1] - calls[0] >= 24);
  assert.deepEqual(metrics.map(metric => [metric.error, metric.status]), [["rate_limit", 429], [undefined, undefined]]);
  assert.equal(retryAfter("Thu, 01 Jan 1970 00:00:02 GMT", 1000), 1000);
  assert.equal(retryAfter("invalid"), undefined);
});

test("nonretryable HTTP and malformed responses retain only sanitized errors", async () => {
  for (const [response, code] of [
    [new Response("fixture-key", { status: 401 }), "http"],
    [new Response("not json"), "invalid_response"],
    [Response.json({ choices: [{ message: { content: "<think>unclosed" } }] }), "invalid_response"],
    [Response.json({ choices: [{ message: { content: "private</think> final" } }] }), "invalid_response"],
    [new Response("x".repeat(1_048_577)), "invalid_response"],
  ] as const) {
    let calls = 0;
    const model = createProviderRuntime({ async transport() { calls++; return response; } }).resolve(groq);
    await assert.rejects(model.generate(request), (error: unknown) => {
      return error instanceof ProviderError && error.code === code && !error.message.includes("fixture-key");
    });
    assert.equal(calls, 1);
  }
});

test("timeouts abort transport and transient failures exhaust the configured retry bound", async () => {
  const metrics: AttemptMetrics[] = [];
  const timeout = createProviderRuntime({
    observe: metric => metrics.push(metric),
    async transport(_url, init) {
      await sleep(1000, undefined, { signal: init?.signal ?? undefined });
      return Response.json(completion);
    },
  }).resolve({ ...groq, LLM_TIMEOUT_MS: "15" });
  await assert.rejects(timeout.generate(request), { code: "timeout" });
  assert.equal(metrics[0].error, "timeout");

  let calls = 0;
  const retry = createProviderRuntime({
    async transport() { calls++; return new Response(null, { status: 503 }); },
  }).resolve({ ...groq, LLM_RETRIES: "2", LLM_BACKOFF_MS: "1" });
  await assert.rejects(retry.generate(request), { code: "http" });
  assert.equal(calls, 3);
});

test("queue enforces both rolling quotas", async () => {
  for (const [rpm, tpm] of [[1, 100], [100, 5]]) {
    const queue = new LocalProviderQueue({ rpm, tpm, concurrency: 3, maxPending: 3 }, 30);
    const timestamps: number[] = [];
    await Promise.all(Array.from({ length: 2 }, () => queue.run(4, new AbortController().signal, async () => {
      timestamps.push(Date.now());
    })));
    assert.ok(timestamps[1] - timestamps[0] >= 29);
  }
});

test("concurrency is shared across models and queued cancellations never reach the API", async () => {
  let count = 0;
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const runtime = createProviderRuntime({
    async transport() { count++; await hold; return Response.json(completion); },
  });
  const config = { ...groq, LLM_CONCURRENCY: "1", LLM_MAX_PENDING: "1" };
  const a = runtime.resolve(config);
  const b = runtime.resolve({ ...config, LLM_MODEL: "second" });
  const first = a.generate(request);
  const cancel = new AbortController();
  const second = b.generate({ ...request, signal: cancel.signal });
  await assert.rejects(b.generate(request), { code: "queue_full" });
  cancel.abort();
  await assert.rejects(second, { code: "cancelled" });
  release();
  await first;
  assert.equal(count, 1);
  assert.throws(() => runtime.resolve({ ...config, LLM_CONCURRENCY: "2" }), /must match/);
});

test("benchmark blocks live use by default and budgets retry attempts across all phases", async () => {
  const config = {
    ...groq, BENCHMARK_MODELS: "groq:fixture", BENCHMARK_REQUEST_BUDGET: "4", BENCHMARK_TOKEN_BUDGET: "2000",
    BENCHMARK_SEQUENTIAL: "1", BENCHMARK_CONCURRENT_REQUESTS: "1", LLM_BACKOFF_MS: "1",
  };
  let calls = 0;
  const transport: typeof fetch = async () => {
    calls++;
    return calls === 1 ? new Response(null, { status: 503 }) : Response.json(completion);
  };
  await assert.rejects(runBenchmark(config, false, transport), /--live/);
  assert.equal(calls, 0);
  const report = await runBenchmark(config, true, transport);
  assert.equal(calls, 4);
  assert.equal(report.models[0].attempts.requests, 4);
  assert.deepEqual(report.models[0].phases[2].errors, { budget: 1 });
  const lowBudget = await runBenchmark({ ...config, BENCHMARK_TOKEN_BUDGET: "1" }, true, transport);
  assert.equal(calls, 4);
  assert.equal(lowBudget.models[0].attempts.requests, 0);
});

test("multi-provider benchmark validates credentials before sending any request", async () => {
  let calls = 0;
  const transport: typeof fetch = async () => { calls++; return Response.json(completion); };
  await assert.rejects(runBenchmark({
    BENCHMARK_MODELS: "groq:fixture,cerebras:fixture",
    BENCHMARK_REQUEST_BUDGET: "20", BENCHMARK_TOKEN_BUDGET: "4000",
    GROQ_API_KEY: "fixture-key", LLM_API_KEY: "global-fixture-key",
  }, true, transport), /API key/);
  assert.equal(calls, 0);
});
