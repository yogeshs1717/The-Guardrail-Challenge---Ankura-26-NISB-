export interface ModelMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export interface ModelAttempt {
  readonly latencyMs: number;
  readonly estimatedTokens: number;
  readonly usage?: ModelReply["usage"];
  readonly error?: string;
}

export interface ModelRequest {
  readonly messages: readonly ModelMessage[];
  readonly maxOutputTokens: number;
  readonly signal?: AbortSignal;
  readonly observeAttempt?: (attempt: ModelAttempt) => void;
}

export interface ModelReply {
  readonly text: string;
  readonly usage?: {
    readonly inputTokens?: number;
    readonly outputTokens?: number;
    readonly reasoningTokens?: number;
    readonly totalTokens?: number;
  };
}

export interface ModelProvider {
  readonly providerId: string;
  readonly modelId: string;
  generate(request: ModelRequest): Promise<ModelReply>;
}
