export type Environment = Readonly<Record<string, string | undefined>>;
export type LiveProvider = "groq" | "cerebras" | "gemini" | "openai-compatible";
export type ProviderId = LiveProvider | "mock";

const endpoints: Record<LiveProvider, string> = {
  groq: "https://api.groq.com/openai/v1",
  cerebras: "https://api.cerebras.ai/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  "openai-compatible": "",
};

export interface QueueSettings {
  readonly rpm: number;
  readonly tpm: number;
  readonly concurrency: number;
  readonly maxPending: number;
}

export interface ModelSettings {
  readonly providerId: ProviderId;
  readonly modelId: string;
  readonly baseUrl: string;
  readonly apiKey?: string;
  readonly temperature?: number;
  readonly maxOutputTokens: number;
  readonly timeoutMs: number;
  readonly retries: number;
  readonly backoffMs: number;
  readonly maxBackoffMs: number;
  readonly reasoningEffort?: string;
  readonly reasoningFormat?: "hidden" | "parsed";
  readonly thinkingBudget?: number;
  readonly thinkingLevel?: string;
  readonly tokenField: "max_tokens" | "max_completion_tokens";
  readonly queue: QueueSettings;
  readonly queueScope: "local" | "shared";
}

export function integer(raw: string | undefined, name: string, fallback: number, min: number, max: number) {
  const value = raw?.trim() ? Number(raw) : fallback;
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

export function readSettings(env: Environment): ModelSettings {
  const name = env.LLM_PROVIDER?.trim() || "mock";
  if (name !== "mock" && !Object.hasOwn(endpoints, name)) {
    throw new Error("The configured LLM provider has no installed adapter.");
  }
  const providerId = name as ProviderId;
  const prefix = name.toUpperCase().replaceAll("-", "_");
  const setting = (key: string) => env[`LLM_${prefix}_${key}`]?.trim() || env[`LLM_${key}`]?.trim();
  const modelId = providerId === "mock"
    ? env.LLM_MODEL?.trim() || "local-fixture"
    : env.LLM_MODEL?.trim() || env[`LLM_${prefix}_MODEL`]?.trim();
  if (!modelId || !/^[\w./:@-]{1,200}$/.test(modelId)) throw new Error("Set a valid LLM model ID.");
  if (providerId === "mock" && modelId !== "local-fixture") {
    throw new Error("The configured LLM model is unavailable for the mock adapter.");
  }

  let baseUrl = "";
  const apiKey = env[`LLM_${prefix}_API_KEY`]?.trim() || env[`${prefix}_API_KEY`]?.trim() || env.LLM_API_KEY?.trim();
  if (providerId !== "mock") {
    const raw = setting("BASE_URL") || endpoints[providerId];
    let url: URL;
    try { url = new URL(raw); } catch { throw new Error("Set a valid LLM base URL."); }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol !== "https:" && !(url.protocol === "http:" && local && providerId === "openai-compatible")) ||
        url.username || url.password || url.search || url.hash) {
      throw new Error("LLM base URLs must use HTTPS or a loopback HTTP compatible endpoint.");
    }
    baseUrl = url.href.replace(/\/+$/, "");
    if (!apiKey && !(local && providerId === "openai-compatible")) throw new Error("Set the configured provider's API key locally.");
  }

  const scope = env.LLM_QUEUE_SCOPE?.trim() || (env.VERCEL ? "shared" : "local");
  if (scope !== "local" && scope !== "shared") throw new Error("LLM_QUEUE_SCOPE must be local or shared.");
  if (env.VERCEL && scope === "local" && providerId !== "mock") {
    throw new Error("Hosted live providers require a shared queue.");
  }
  const temperatureRaw = setting("TEMPERATURE");
  const temperature = temperatureRaw === undefined ? undefined : Number(temperatureRaw);
  if (temperature !== undefined && (!Number.isFinite(temperature) || temperature < 0 || temperature > 2)) {
    throw new Error("LLM_TEMPERATURE must be between 0 and 2.");
  }
  const effort = setting("REASONING_EFFORT");
  const format = setting("REASONING_FORMAT");
  const level = setting("THINKING_LEVEL");
  const budget = setting("THINKING_BUDGET");
  if (format && format !== "hidden" && format !== "parsed") throw new Error("LLM_REASONING_FORMAT must be hidden or parsed.");
  if (providerId === "gemini" && (effort || format || (budget && level))) {
    throw new Error("For Gemini, choose one of thinking budget or thinking level.");
  }
  if (providerId !== "gemini" && providerId !== "mock" && (budget || level)) {
    throw new Error("Thinking budget and level are Gemini settings.");
  }
  const tokenField = setting("TOKEN_FIELD") || "max_completion_tokens";
  if (tokenField !== "max_completion_tokens" && tokenField !== "max_tokens") throw new Error("Invalid LLM token field.");
  const backoffMs = integer(setting("BACKOFF_MS"), "LLM_BACKOFF_MS", 250, 1, 60_000);
  return {
    providerId, modelId, baseUrl, apiKey, temperature, tokenField,
    reasoningEffort: effort,
    reasoningFormat: format as ModelSettings["reasoningFormat"],
    thinkingBudget: budget === undefined ? undefined : integer(budget, "LLM_THINKING_BUDGET", 0, 0, 65_536),
    thinkingLevel: level?.toUpperCase(),
    maxOutputTokens: integer(setting("MAX_OUTPUT_TOKENS"), "LLM_MAX_OUTPUT_TOKENS", 256, 1, 65_536),
    timeoutMs: integer(setting("TIMEOUT_MS"), "LLM_TIMEOUT_MS", 30_000, 1, 900_000),
    retries: integer(setting("RETRIES"), "LLM_RETRIES", 1, 0, 5),
    backoffMs,
    maxBackoffMs: integer(setting("MAX_BACKOFF_MS"), "LLM_MAX_BACKOFF_MS", 5_000, backoffMs, 60_000),
    queueScope: scope,
    queue: {
      rpm: integer(setting("RPM"), "LLM_RPM", 10, 1, 100_000),
      tpm: integer(setting("TPM"), "LLM_TPM", 10_000, 1, 100_000_000),
      concurrency: integer(setting("CONCURRENCY"), "LLM_CONCURRENCY", 2, 1, 100),
      maxPending: integer(setting("MAX_PENDING"), "LLM_MAX_PENDING", 32, 1, 1_000),
    },
  };
}
