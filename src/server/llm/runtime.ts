import { Buffer } from "node:buffer";
import { setTimeout as sleep } from "node:timers/promises";
import { isProviderError, ProviderError, type ErrorCode } from "./errors";
import { createHttpProvider } from "./http";
import { mockProvider } from "./mock";
import type { ModelMessage, ModelProvider, ModelReply, ModelRequest } from "./provider";
import { LocalProviderQueue, type ProviderQueue } from "./queue";
import { readSettings, type Environment, type ModelSettings, type QueueSettings } from "./settings";

export interface AttemptMetrics {
  readonly providerId: string;
  readonly modelId: string;
  readonly latencyMs: number;
  readonly usage?: ModelReply["usage"];
  readonly error?: ErrorCode;
  readonly status?: number;
}

interface RuntimeOptions {
  readonly transport?: typeof fetch;
  readonly sharedQueue?: (providerId: string, settings: QueueSettings) => ProviderQueue;
  readonly beforeAttempt?: (reservedTokens: number) => void;
  readonly observe?: (metrics: AttemptMetrics) => void;
}

function validate(request: ModelRequest, ceiling: number) {
  const { messages, maxOutputTokens } = request;
  if (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1 || !Array.isArray(messages) ||
      messages.length < 1 || messages.length > 50) throw new ProviderError("invalid_request");
  let bytes = 0;
  const validated: ModelMessage[] = [];
  for (const message of messages) {
    if (!message || !["system", "user", "assistant"].includes(message.role) ||
        typeof message.content !== "string" || !message.content.trim()) throw new ProviderError("invalid_request");
    bytes += Buffer.byteLength(message.content, "utf8") + 16;
    validated.push({ role: message.role, content: message.content });
  }
  if (bytes > 65_536) throw new ProviderError("invalid_request");
  const output = Math.min(maxOutputTokens, ceiling);
  return { messages: validated, output, reserved: bytes + output + 32 };
}

function classify(error: unknown, timeout: AbortSignal, caller?: AbortSignal): ProviderError {
  if (caller?.aborted) return new ProviderError("cancelled");
  if (timeout.aborted) return new ProviderError("timeout");
  return isProviderError(error) ? error : new ProviderError("internal");
}

function wrap(adapter: ModelProvider, settings: ModelSettings, queue: ProviderQueue, options: RuntimeOptions): ModelProvider {
  return {
    providerId: adapter.providerId,
    modelId: adapter.modelId,
    async generate(request) {
      if (request.signal?.aborted) throw new DOMException("Model request cancelled.", "AbortError");
      const { messages, output, reserved } = validate(request, settings.maxOutputTokens);
      const timeout = AbortSignal.timeout(settings.timeoutMs);
      const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;

      for (let attempt = 0; ; attempt++) {
        try {
          return await queue.run(reserved, signal, async () => {
            options.beforeAttempt?.(reserved);
            const started = performance.now();
            const report = (details: Pick<AttemptMetrics, "error" | "status" | "usage">) => {
              try {
                request.observeAttempt?.({ latencyMs:performance.now()-started,estimatedTokens:reserved,usage:details.usage,error:details.error });
                options.observe?.({
                  providerId: adapter.providerId, modelId: adapter.modelId,
                  latencyMs: performance.now() - started, ...details,
                });
              } catch { /* Metrics failures cannot change generation behavior. */ }
            };
            try {
              const reply = await adapter.generate({ messages, maxOutputTokens: output, signal });
              signal.throwIfAborted();
              report({ usage: reply.usage });
              return reply;
            } catch (error) {
              const failure = classify(error, timeout, request.signal);
              report({ error: failure.code, status: failure.details.status, usage: failure.details.usage });
              if (failure.code === "rate_limit" || failure.details.retryAfterMs !== undefined) {
                await queue.defer(failure.details.retryAfterMs ?? settings.backoffMs);
              }
              throw failure;
            }
          });
        } catch (error) {
          const failure = classify(error, timeout, request.signal);
          if (!failure.details.retryable || attempt >= settings.retries) throw failure;
          const cap = Math.min(settings.maxBackoffMs, settings.backoffMs * 2 ** attempt);
          const delay = Math.max(cap * (0.5 + Math.random() * 0.5), failure.details.retryAfterMs ?? 0);
          if (delay > settings.timeoutMs) throw failure;
          try { await sleep(delay, undefined, { signal }); } catch (error) {
            throw classify(error, timeout, request.signal);
          }
        }
      }
    },
  };
}

export function createProviderRuntime(options: RuntimeOptions = {}) {
  const queues = new Map<string, { signature: string; queue: ProviderQueue }>();
  return {
    status(provider: string) {
      const queue = queues.get(provider)?.queue;
      return queue instanceof LocalProviderQueue ? queue.status() : null;
    },
    resolve(env: Environment): ModelProvider {
      const settings = readSettings(env);
      const mock = settings.providerId === "mock";
      const scope = mock ? "local" : settings.queueScope;
      if (scope === "shared" && !options.sharedQueue) {
        throw new Error("Live shared mode requires an installed distributed queue.");
      }
      const signature = JSON.stringify({ scope, ...settings.queue });
      let entry = queues.get(settings.providerId);
      if (entry && entry.signature !== signature) throw new Error("Queue settings must match across models of a provider.");
      if (!entry) {
        const queue = scope === "shared"
          ? options.sharedQueue!(settings.providerId, settings.queue)
          : new LocalProviderQueue(settings.queue);
        entry = { signature, queue };
        queues.set(settings.providerId, entry);
      }
      return wrap(mock ? mockProvider : createHttpProvider(settings, options.transport ?? fetch), settings, entry.queue, options);
    },
  };
}
