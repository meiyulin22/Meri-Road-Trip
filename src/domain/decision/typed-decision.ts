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

export type DecisionQuestion = ChoiceQuestion | NoulQuestion;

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

export type DecisionAnswer = ChoiceAnswer | NoulAnswer;

export type DecisionFailure =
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
