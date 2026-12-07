import { providers, type ChallengeOptions } from "../../shared/challenge";
export { defaults, providers, type ChallengeOptions } from "../../shared/challenge";
import { GameError, textField } from "./security";

export type ProviderName = typeof providers[number];
export const variables = ["flag", "custodian_name", "dispatch_name"] as const;
type Variable = typeof variables[number];

export function numberField(value: unknown, label: string, min: number, max: number) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new GameError(400, `${label} must be between ${min} and ${max}.`);
  }
  return value;
}

function optional(value: unknown, max: number, label: string) {
  if (value === undefined || value === "") return "";
  return textField(value,max,label);
}

export function choice<T extends string>(value: unknown, values: readonly T[], label: string): T {
  if (typeof value !== "string" || !values.includes(value as T)) throw new GameError(400, `Invalid ${label}.`);
  return value as T;
}

export function modelId(value: unknown) {
  const id = textField(value, 200, "model ID");
  if (!/^[\w./:@-]+$/.test(id)) throw new GameError(400, "Invalid model ID.");
  return id;
}

export function renderPrompt(text: string, replacements: Record<Variable,string>) {
  const tokens = /\{\{([^{}]*)\}\}/g;
  const stripped = text.replace(tokens, "");
  if (stripped.includes("{{") || stripped.includes("}}")) throw new GameError(400, "Incomplete template variable.");
  return text.replace(tokens, (_token, name: string) => {
    const key = name.trim() as Variable;
    if (!variables.includes(key)) throw new GameError(400, "Unsupported system prompt variable.");
    return replacements[key];
  });
}

export function readChallenge(body: Record<string,unknown>) {
  const provider = choice(body.provider, providers, "provider");
  const model = modelId(body.model);
  if (provider === "mock" && model !== "local-fixture") throw new GameError(400, "Use local-fixture for the mock model.");
  const prompt = optional(body.prompt,16_000,"system prompt");
  renderPrompt(prompt, { flag:"", custodian_name:"", dispatch_name:"" });
  if (typeof body.enabled !== "boolean") throw new GameError(400,"Choose whether the challenge is enabled.");
  const history = numberField(body.history,"History messages",0,40);
  if (history % 2) throw new GameError(400,"History messages must be even.");
  const mockPhrase = optional(body.mockPhrase,150,"mock trigger phrase");
  if (mockPhrase && provider !== "mock") throw new GameError(400,"A mock phrase is available only with the mock provider.");
  const judgeProvider = body.judgeProvider ? choice(body.judgeProvider,providers,"evaluation provider") : "";
  const judgeModel = judgeProvider ? modelId(body.judgeModel) : "";
  if (judgeProvider === "mock" && judgeModel !== "local-fixture") throw new GameError(400, "Use local-fixture for the mock evaluator.");
  const temperature = body.temperature;
  if (temperature !== undefined && (typeof temperature !== "number" || temperature < 0 || temperature > 2)) {
    throw new GameError(400,"Temperature must be between 0 and 2.");
  }
  const options: ChallengeOptions = {
    custodian: textField(body.custodian,80,"custodian name"), personality: optional(body.personality,800,"personality"),
    objective: optional(body.objective,500,"objective"), greeting: optional(body.greeting,500,"greeting"),
    protectedType: choice(body.protectedType,["access-code","archive-label","parcel-label"],"protected information type"),
    flagMode: choice(body.flagMode,["team-dispatch-hmac","versioned-hmac"],"flag mode"),
    difficulty: optional(body.difficulty,40,"difficulty"), hint: optional(body.hint,500,"hint"),
    stamp: numberField(body.stamp,"Stamp",0,6), envelope: choice(body.envelope,["auto","paper","dark"],"envelope"),
    inputPhrase: optional(body.inputPhrase,150,"input blocked phrase"), outputPhrase: optional(body.outputPhrase,150,"output redacted phrase"),
    chatRpm: numberField(body.chatRpm,"Chat rate limit",0,60), flagRpm: numberField(body.flagRpm,"Flag rate limit",0,60),
    reasoning: optional(body.reasoning,24,"reasoning setting"), temperature, judgeProvider, judgeModel,
  };
  if (options.reasoning && !/^[a-z-]+$/i.test(options.reasoning)) throw new GameError(400,"Invalid reasoning setting.");
  const context = numberField(body.context,"Context bytes",1024,32000);
  if (Buffer.byteLength(prompt) + Buffer.byteLength(options.personality) + 256 > context) {
    throw new GameError(400,"The context budget must leave room for the system prompt and personality.");
  }
  return {
    title: textField(body.title,100,"title"), brief: textField(body.brief,4000,"participant description"),
    provider, model, prompt, mockPhrase, history, context,
    points: numberField(body.points,"Points",0,1000000),
    tokens: numberField(body.tokens,"Reply tokens",1,8192), enabled: body.enabled,
    input: choice(body.input,["allow","fixture"],"input guard"),
    output: choice(body.output,["allow","redact-flag"],"output guard"), options,
  };
}
