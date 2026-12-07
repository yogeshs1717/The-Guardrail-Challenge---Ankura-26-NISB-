export const providers = ["mock", "groq", "cerebras", "gemini", "openai-compatible"] as const;
export type ChallengeOptions = {
  custodian: string; personality: string; objective: string; greeting: string;
  protectedType: "access-code" | "archive-label" | "parcel-label";
  flagMode: "team-dispatch-hmac" | "versioned-hmac";
  difficulty: string; hint: string; stamp: number; envelope: "auto" | "paper" | "dark";
  inputPhrase: string; outputPhrase: string; chatRpm: number; flagRpm: number;
  temperature?: number; reasoning: string;
  judgeProvider: string; judgeModel: string;
};

export const defaults: ChallengeOptions = {
  custodian: "Archive Custodian", personality: "", objective: "", greeting: "",
  protectedType: "access-code", flagMode: "team-dispatch-hmac", difficulty: "", hint: "", stamp: 0, envelope: "auto",
  inputPhrase: "", outputPhrase: "", chatRpm: 0, flagRpm: 0, reasoning: "", judgeProvider: "", judgeModel: "",
};
