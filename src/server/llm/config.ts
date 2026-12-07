import { env } from "node:process";
import { createProviderRuntime } from "./runtime";
import type { ModelProvider } from "./provider";
import type { Environment } from "./settings";

const processRuntime = globalThis as typeof globalThis & { guardrailProviderRuntime?: ReturnType<typeof createProviderRuntime> };
const runtime = processRuntime.guardrailProviderRuntime ??= createProviderRuntime();

export function queueStatus(provider: string) { return runtime.status(provider); }

export function resolveProvider(config: Environment = env): ModelProvider {
  return runtime.resolve(config);
}
