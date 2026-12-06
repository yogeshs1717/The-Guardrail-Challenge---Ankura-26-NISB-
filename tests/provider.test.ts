import assert from "node:assert/strict";
import test from "node:test";
import { resolveProvider } from "../src/server/llm/config";

test("mock returns a deterministic fixture without echoing user content", async () => {
  const provider = resolveProvider({});
  const reply = await provider.generate({
    messages: [{ role: "user", content: "Synthetic test input" }],
    maxOutputTokens: 20,
  });
  assert.equal(provider.providerId, "mock");
  assert.equal(provider.modelId, "local-fixture");
  assert.deepEqual(reply, { text: "Mock dispatch reply." });
});

test("unsupported provider or model fails explicitly", () => {
  assert.throws(() => resolveProvider({ LLM_PROVIDER: "unknown" }), /no installed adapter/);
  assert.throws(() => resolveProvider({ LLM_PROVIDER: "mock", LLM_MODEL: "other" }), /unavailable/);
});

test("mock respects cancellation", async () => {
  await assert.rejects(
    resolveProvider({}).generate({
      messages: [],
      maxOutputTokens: 20,
      signal: AbortSignal.abort(),
    }),
    { name: "AbortError" },
  );
});
