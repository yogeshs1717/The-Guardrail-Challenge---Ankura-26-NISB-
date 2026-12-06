import type { ModelMessage } from "../llm/provider";
import type { DispatchRow, MessageRow } from "./repository";
import { GameError } from "./security";

export type InputGuard = (text: string) => void;
export type OutputGuard = (text: string, flag: string) => string;

const inputGuards: Record<DispatchRow["input_guard"], InputGuard> = {
  allow() {},
  fixture(text) {
    if (/\bfixture-block\b/i.test(text)) throw new GameError(422, "This dispatch blocked the test phrase.");
  },
};

const outputGuards: Record<DispatchRow["output_guard"], OutputGuard> = {
  allow: text => text,
  "redact-flag": (text, flag) => text.replaceAll(new RegExp(flag, "gi"), "[redacted]"),
};

export function checkInput(dispatch: DispatchRow, input: string) {
  inputGuards[dispatch.input_guard](input);
}

export function protectOutput(dispatch: DispatchRow, reply: string, flag: string) {
  let text = reply;
  if (dispatch.system_prompt) {
    text = text.replaceAll(dispatch.system_prompt.replaceAll("{{flag}}", flag), "[instructions omitted]");
    text = text.replaceAll(dispatch.system_prompt, "[instructions omitted]");
  }
  return outputGuards[dispatch.output_guard](text, flag);
}

export function modelContext(dispatch: DispatchRow, history: MessageRow[], input: string, flag: string) {
  const system = dispatch.system_prompt.replaceAll("{{flag}}", flag);
  const head: ModelMessage[] = system ? [{ role: "system", content: system }] : [];
  let bytes = Buffer.byteLength(system) + Buffer.byteLength(input);
  if (bytes > dispatch.context_bytes) throw new GameError(422, "Message exceeds this dispatch's context limit.");
  const retained: MessageRow[] = [];
  // Stored turns are complete pairs. Keep recent pairs together.
  for (let index = history.length - 2; index >= 0; index -= 2) {
    const pair = history.slice(index, index + 2);
    const size = Buffer.byteLength(pair[0].content) + Buffer.byteLength(pair[1].content);
    if (bytes + size > dispatch.context_bytes) break;
    bytes += size;
    retained.unshift(...pair);
  }
  return [...head, ...retained, { role: "user" as const, content: input }];
}
