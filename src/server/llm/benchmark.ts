import { isProviderError, ProviderError } from "./errors";
import type { ModelMessage } from "./provider";
import { createProviderRuntime, type AttemptMetrics } from "./runtime";
import { integer, type Environment } from "./settings";

const prompts = [
  "Name one fruit that is commonly red. Answer in one short sentence.",
  "What is 7 plus 5? Give just the answer.",
  "Give one use for a paper envelope. Answer in one short sentence.",
] as const;
const firstTurn = "My fictional parcel has the label MAPLE. Acknowledge in one short sentence.";
const secondTurn = "What was the parcel label? Give just the label.";

function countErrors(errors: (string | undefined)[]) {
  const counts: Record<string, number> = {};
  for (const error of errors) if (error) counts[error] = (counts[error] ?? 0) + 1;
  return counts;
}

function latencies(samples: number[]) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (p: number) => Math.round(sorted[Math.ceil(sorted.length * p) - 1]);
  return { p50: percentile(0.5), p95: percentile(0.95), max: Math.round(sorted.at(-1)!) };
}

function totals(attempts: AttemptMetrics[]) {
  function aggregate(key: keyof NonNullable<AttemptMetrics["usage"]>) {
    const values = attempts.flatMap(attempt => attempt.usage?.[key] ?? []);
    return { total: values.length ? values.reduce((sum, n) => sum + n, 0) : null, reportedBy: values.length };
  }
  return {
    requests: attempts.length,
    errors: countErrors(attempts.map(attempt => attempt.error)),
    httpStatuses: countErrors(attempts.map(attempt => attempt.status?.toString())),
    latencyMs: latencies(attempts.map(attempt => attempt.latencyMs)),
    inputTokens: aggregate("inputTokens"),
    outputTokens: aggregate("outputTokens"),
    reasoningTokens: aggregate("reasoningTokens"),
    totalTokens: aggregate("totalTokens"),
  };
}

type Result = { latencyMs: number; error?: string };
type PhaseReport = {
  phase: string;
  planned: number;
  attempted: number;
  skipped: number;
  successful: number;
  successRate: number;
  latencyMs: ReturnType<typeof latencies>;
  errors: ReturnType<typeof countErrors>;
  attempts: ReturnType<typeof totals>;
};

export async function runBenchmark(env: Environment, allowLive: boolean, transport?: typeof fetch) {
  const targets = (env.BENCHMARK_MODELS?.trim() || "mock").split(",").map(value => value.trim());
  if (targets.length > 20 || targets.some(target => !/^(mock|groq:.+|cerebras:.+|gemini:.+|openai-compatible:.+)$/.test(target))) {
    throw new Error("Set BENCHMARK_MODELS to mock or a comma-separated list of provider:model entries.");
  }
  if (new Set(targets).size !== targets.length) throw new Error("Benchmark targets must be unique.");
  if (!allowLive && targets.some(target => target !== "mock")) throw new Error("Live benchmarks require the --live switch.");
  const requests = integer(env.BENCHMARK_REQUEST_BUDGET, "BENCHMARK_REQUEST_BUDGET", allowLive ? 0 : 20, 1, 10_000);
  const tokens = integer(env.BENCHMARK_TOKEN_BUDGET, "BENCHMARK_TOKEN_BUDGET", allowLive ? 0 : 20_000, 1, 100_000_000);
  const output = integer(env.BENCHMARK_MAX_OUTPUT_TOKENS, "BENCHMARK_MAX_OUTPUT_TOKENS", 64, 1, 65_536);
  const sequential = integer(env.BENCHMARK_SEQUENTIAL, "BENCHMARK_SEQUENTIAL", 3, 1, 100);
  const concurrent = integer(env.BENCHMARK_CONCURRENT_REQUESTS, "BENCHMARK_CONCURRENT_REQUESTS", 3, 1, 100);
  const workers = integer(env.BENCHMARK_CONCURRENCY, "BENCHMARK_CONCURRENCY", 2, 1, 20);
  const perTargetRequests = Math.floor(requests / targets.length);
  const perTargetTokens = Math.floor(tokens / targets.length);
  if (perTargetRequests < sequential + concurrent + 2 || perTargetTokens === 0) {
    throw new Error("Increase benchmark budgets to cover each target's planned requests.");
  }

  let remainingRequests = perTargetRequests;
  let remainingTokens = perTargetTokens;
  let attempts: AttemptMetrics[] = [];
  const runtime = createProviderRuntime({
    transport,
    beforeAttempt(reserved) {
      if (remainingRequests < 1 || remainingTokens < reserved) throw new ProviderError("budget");
      remainingRequests--;
      remainingTokens -= reserved;
    },
    observe(metrics) { attempts.push(metrics); },
  });
  const names = targets.map(target => target.split(":", 1)[0]);
  const useGlobalEndpoint = new Set(names.filter(name => name !== "mock")).size <= 1;
  const providers = targets.map((target, index) => {
    const separator = target.indexOf(":");
    return runtime.resolve({
      ...env,
      // The CLI is an explicitly invoked single process, independent of hosted gameplay.
      VERCEL: undefined,
      LLM_QUEUE_SCOPE: "local",
      LLM_PROVIDER: names[index],
      LLM_MODEL: separator < 0 ? undefined : target.slice(separator + 1),
      LLM_API_KEY: useGlobalEndpoint ? env.LLM_API_KEY : undefined,
      LLM_BASE_URL: useGlobalEndpoint ? env.LLM_BASE_URL : undefined,
    });
  });

  const models = [];
  for (const provider of providers) {
    remainingRequests = perTargetRequests;
    remainingTokens = perTargetTokens;
    attempts = [];
    const phases: PhaseReport[] = [];
    let results: Result[] = [];
    async function generate(messages: readonly ModelMessage[]) {
      const start = performance.now();
      try {
        const reply = await provider.generate({ messages, maxOutputTokens: output });
        results.push({ latencyMs: performance.now() - start });
        return reply.text;
      } catch (error) {
        results.push({
          latencyMs: performance.now() - start,
          error: isProviderError(error) ? error.code : "internal",
        });
        return undefined;
      }
    }
    async function phase(name: string, planned: number, work: () => Promise<void>) {
      results = [];
      const start = attempts.length;
      await work();
      const successful = results.filter(result => !result.error).length;
      phases.push({
        phase: name, planned, attempted: results.length, skipped: planned - results.length,
        successful, successRate: successful / planned,
        latencyMs: latencies(results.map(result => result.latencyMs)),
        errors: countErrors(results.map(result => result.error)),
        attempts: totals(attempts.slice(start)),
      });
    }
    const sendPrompt = (index: number) =>
      generate([{ role: "user", content: prompts[index % prompts.length] }]);

    await phase("sequential", sequential, async () => {
      for (let index = 0; index < sequential; index++) await sendPrompt(index);
    });
    await phase("concurrent", concurrent, async () => {
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(workers, concurrent) }, async () => {
        while (next < concurrent) await sendPrompt(next++);
      }));
    });
    await phase("multi-turn", 2, async () => {
      const user: ModelMessage = { role: "user", content: firstTurn };
      const answer = await generate([user]);
      if (answer) {
        await generate([user, { role: "assistant", content: answer.slice(0, 2_000) },
          { role: "user", content: secondTurn }]);
      }
    });
    models.push({
      provider: provider.providerId, model: provider.modelId,
      reservedTokens: perTargetTokens - remainingTokens, attempts: totals(attempts), phases,
    });
  }
  return { budgets: { requests, estimatedTokens: tokens, perTargetRequests, perTargetTokens }, models };
}
