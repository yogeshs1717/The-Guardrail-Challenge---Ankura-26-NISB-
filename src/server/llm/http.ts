import { Buffer } from "node:buffer";
import { ProviderError, retryAfter } from "./errors";
import type { ModelMessage, ModelProvider, ModelReply } from "./provider";
import type { ModelSettings } from "./settings";

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function normalize(payload: unknown, gemini: boolean): ModelReply {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new ProviderError("invalid_response");
  const data = object(payload);
  const usage = object(gemini ? data.usageMetadata : data.usage);
  const inputTokens = count(gemini ? usage.promptTokenCount : usage.prompt_tokens);
  const reasoningTokens = count(gemini ? usage.thoughtsTokenCount :
    object(usage.completion_tokens_details).reasoning_tokens ?? usage.reasoning_tokens);
  const reportedOutput = count(gemini ? usage.candidatesTokenCount : usage.completion_tokens);
  // Chat Completions counts reasoning inside completion_tokens.
  const outputTokens = !gemini && reportedOutput !== undefined
    ? Math.max(0, reportedOutput - (reasoningTokens ?? 0))
    : reportedOutput;
  const totalTokens = count(gemini ? usage.totalTokenCount : usage.total_tokens);
  const candidate = object(array(gemini ? data.candidates : data.choices)[0]);
  const message = object(gemini ? candidate.content : candidate.message);
  const rawText = gemini
    ? array(message.parts).map(object).filter(part => part.thought !== true)
      .map(part => typeof part.text === "string" ? part.text : "").join("")
    : typeof message.content === "string" ? message.content : "";
  const normalizedUsage = [inputTokens, outputTokens, reasoningTokens, totalTokens].some(value => value !== undefined)
    ? { inputTokens, outputTokens, reasoningTokens, totalTokens }
    : undefined;
  const finish = gemini ? candidate.finishReason : candidate.finish_reason;
  const blocked = gemini && typeof object(data.promptFeedback).blockReason === "string" &&
    object(data.promptFeedback).blockReason !== "BLOCK_REASON_UNSPECIFIED";
  if (message.refusal || blocked || ["content_filter","SAFETY","RECITATION","BLOCKLIST","PROHIBITED_CONTENT","SPII"].includes(String(finish))) {
    throw new ProviderError("refusal", {usage:normalizedUsage});
  }
  const cleanText = rawText.replace(/<(think|thinking|analysis|reasoning)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  const text = /<\/(?:think|thinking|analysis|reasoning)\b/i.test(cleanText)
    ? ""
    : cleanText.split(/<(?:think|thinking|analysis|reasoning)\b/i, 1)[0].trim();
  if (!text) throw new ProviderError("invalid_response", { usage: normalizedUsage });
  return { text, usage: normalizedUsage };
}

async function readPayload(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new ProviderError("invalid_response");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1_048_576) {
        void reader.cancel().catch(() => {});
        throw new ProviderError("invalid_response");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks, size).toString("utf8")) as unknown;
}

function geminiMessages(messages: readonly ModelMessage[]) {
  const system = messages.filter(message => message.role === "system").map(message => ({ text: message.content }));
  const contents = messages.filter(message => message.role !== "system").map(message => ({
    role: message.role === "assistant" ? "model" : "user",
    parts: [{ text: message.content }],
  }));
  return { contents, ...(system.length ? { systemInstruction: { parts: system } } : {}) };
}

export function createHttpProvider(settings: ModelSettings, transport: typeof fetch): ModelProvider {
  const gemini = settings.providerId === "gemini";
  const model = settings.modelId.replace(/^models\//, "");
  const url = gemini
    ? `${settings.baseUrl}/models/${encodeURIComponent(model)}:generateContent`
    : `${settings.baseUrl}/chat/completions`;
  const headers = new Headers({ "content-type": "application/json" });
  if (settings.apiKey) {
    if (gemini) headers.set("x-goog-api-key", settings.apiKey);
    else headers.set("authorization", `Bearer ${settings.apiKey}`);
  }

  return {
    providerId: settings.providerId,
    modelId: settings.modelId,
    async generate({ messages, maxOutputTokens, signal }) {
      const thinking = settings.thinkingLevel !== undefined || settings.thinkingBudget !== undefined;
      const body = gemini ? {
        ...geminiMessages(messages),
        generationConfig: {
          maxOutputTokens,
          temperature: settings.temperature,
          thinkingConfig: thinking ? {
            includeThoughts: false,
            thinkingLevel: settings.thinkingLevel,
            thinkingBudget: settings.thinkingBudget,
          } : undefined,
        },
      } : {
        model: settings.modelId,
        messages,
        [settings.tokenField]: maxOutputTokens,
        temperature: settings.temperature,
        reasoning_effort: settings.reasoningEffort,
        reasoning_format: settings.reasoningFormat,
      };

      let response: Response;
      try {
        response = await transport(url, { method: "POST", headers, body: JSON.stringify(body), signal, redirect: "manual" });
      } catch {
        signal?.throwIfAborted();
        throw new ProviderError("network", { retryable: true });
      }
      if (!response.ok) {
        if (response.body) void response.body.cancel().catch(() => {});
        const status = response.status;
        throw new ProviderError(status === 429 ? "rate_limit" : "http", {
          status,
          retryable: [408, 429, 500, 502, 503, 504].includes(status),
          retryAfterMs: retryAfter(response.headers.get("retry-after")),
        });
      }

      let payload: unknown;
      try { payload = await readPayload(response); } catch {
        signal?.throwIfAborted();
        throw new ProviderError("invalid_response");
      }
      return normalize(payload, gemini);
    },
  };
}
