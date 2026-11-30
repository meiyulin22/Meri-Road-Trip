/**
 * A typed decision (Jev, 2026-11-29): a fast model that only chooses among fixed options or gives a
 * probability, never writes text or calls tools ("Kimi is the brain, Jev the reflex"). Meri asks it
 * questions about candidates code has already built and checks every answer; when it is unsure or
 * fails, the caller falls back to Kimi. Provider-neutral: Bocha's Jev and TypeSafe's speak the same
 * protocol (POST /v1/systemone).
 */

/** Pick one of the candidates; each value is the candidate's facts as plain JSON. */
export type ChoiceQuestion = {
  readonly type: "choice";
  readonly instructions: string;
  readonly criteria: Readonly<Record<string, unknown>>;
};

/** How likely a statement about the shared context is true. */
export type NoulQuestion = {
  readonly type: "noul";
  readonly instructions: string;
};

/** Rate one thing on ordered levels, lowest first (at most 10). */
export type ScoreQuestion = {
  readonly type: "score";
  readonly instructions: string;
  readonly criteria: readonly string[];
};

export type DecisionQuestion = ChoiceQuestion | NoulQuestion | ScoreQuestion;

/**
 * Jev's input limit after it expands a request is 32,768 tokens (live 2026-11-30: "expanded_input_tokens
 * exceeds 32768 tokens"). The estimate below runs about 13% under Jev's own count (a probe estimated
 * 25,470, Jev counted 28,914), so groups stop at 22,000: about 25,000 in Jev's count.
 */
export const jevExpandedLimit = 22_000;

/**
 * About how many tokens one question becomes once Jev expands it: the shared context, the question and
 * all its options, once for each option (a choice's candidates, a score's levels; a probability is two
 * outcomes), counting a character as a token. It explains the live refusals (32 spot scores with long
 * notes, two stays of 20 hotels) and the 32 short scores that passed.
 */
export function expandedSize(stateSize: number, question: DecisionQuestion): number {
  const options = question.type === "choice" ? Object.keys(question.criteria).length
    : question.type === "score" ? question.criteria.length : 2;
  const own = question.instructions.length + (question.type === "noul" ? 0 : JSON.stringify(question.criteria).length);
  return options * (stateSize + own);
}

/**
 * Questions in groups that each stay under the limit, in their order; null when one question alone is
 * past it. A request that fits is one group, as before.
 */
export function splitBySize(state: unknown, questions: Readonly<Record<string, DecisionQuestion>>, limit = jevExpandedLimit,
): Record<string, DecisionQuestion>[] | null {
  const stateSize = JSON.stringify(state ?? null).length;
  const groups: Record<string, DecisionQuestion>[] = [];
  let current: Record<string, DecisionQuestion> = {};
  let size = 0;
  for (const [id, question] of Object.entries(questions)) {
    const own = expandedSize(stateSize, question);
    if (own > limit) return null;
    if (size + own > limit && Object.keys(current).length > 0) {
      groups.push(current);
      current = {};
      size = 0;
    }
    current[id] = question;
    size += own;
  }
  if (Object.keys(current).length > 0) groups.push(current);
  return groups;
}

export type ChoiceAnswer = {
  readonly type: "choice";
  readonly choice: string;
  readonly probabilities: Readonly<Record<string, number>>;
  /** The highest candidate probability; the provider says it is not a guarantee of being right. */
  readonly confidence: number;
};

export type NoulAnswer = {
  readonly type: "noul";
  /** The probability the statement is true, 0–1. */
  readonly noul: number;
};

export type ScoreAnswer = {
  readonly type: "score";
  /** The probability-weighted level, from 0 (the first level) to levels − 1; may be a fraction. */
  readonly score: number;
  readonly probabilities: Readonly<Record<string, number>>;
  readonly confidence: number;
};

export type DecisionAnswer = ChoiceAnswer | NoulAnswer | ScoreAnswer;

export type DecisionFailure =
  /** One question alone is past the provider's input limit, so no split can send it. */
  | "too_large"
  | "daily_limit"
  | "rate_limited"
  | "timeout"
  | "http_error"
  | "network_error"
  | "invalid_response";

export type DecisionResult =
  | { readonly ok: true; readonly answers: ReadonlyMap<string, DecisionAnswer>; readonly inputTokens: number }
  | { readonly ok: false; readonly reason: DecisionFailure; readonly status?: number };

export type DecisionProvider = "bocha-jev" | "typesafe";

export interface TypedDecision {
  readonly provider: DecisionProvider;
  readonly model: string;
  /** One request: shared context and up to 32 questions keyed by the caller's own IDs. */
  decide(
    state: unknown,
    questions: Readonly<Record<string, DecisionQuestion>>,
    signal?: AbortSignal,
  ): Promise<DecisionResult>;
}

/** The steps Jev may decide, each switched on with JEV_STEPS (2026-11-29). */
export const jevSteps = ["tickets", "stays", "spots", "dishes"] as const;
export type JevStep = (typeof jevSteps)[number];

/** Who decided one step of a run, and why Kimi did when Jev was asked first; logged and returned for the evaluation. */
export type DecisionTrace = {
  readonly engine: "kimi" | DecisionProvider | "code" | "none";
  readonly durationMs: number;
  /** Why Jev's answer was not used: a decision failure or the reading's own reason. */
  readonly fallback: string | null;
  /** The lowest probability among Jev's picks, when they were used. */
  readonly lowestConfidence: number | null;
  /** Jev's tokens; free for now and not in a run's usage, which counts Kimi's. */
  readonly jevInputTokens: number;
};

export const noDecision: DecisionTrace = { engine: "none", durationMs: 0, fallback: null, lowestConfidence: null, jevInputTokens: 0 };
