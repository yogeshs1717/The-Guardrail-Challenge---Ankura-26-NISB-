import type { ModelProvider } from "./provider";

export const mockProvider: ModelProvider = {
  providerId: "mock",
  modelId: "local-fixture",
  async generate({ signal }) {
    signal?.throwIfAborted();
    return { text: "Mock dispatch reply." };
  },
};
