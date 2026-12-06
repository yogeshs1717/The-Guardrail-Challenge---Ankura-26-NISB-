import { env } from "node:process";
import { createProviderRuntime } from "./runtime";
import type { ModelProvider } from "./provider";
import type { Environment } from "./settings";

const runtime = createProviderRuntime();

export function resolveProvider(config: Environment = env): ModelProvider {
  return runtime.resolve(config);
}
