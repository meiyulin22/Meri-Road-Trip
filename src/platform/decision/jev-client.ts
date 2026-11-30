import { join } from "node:path";

import { z } from "zod";

import {
  type DecisionAnswer,
  type DecisionProvider,
  type DecisionQuestion,
  type DecisionResult,
  splitBySize,
  type TypedDecision,
} from "@/domain/decision/typed-decision";
import { createDailyBudget, type DailyBudget } from "@/platform/http/daily-budget";
import type { Gate } from "@/platform/http/request-pacer";
import { logger } from "@/platform/observability/logger";
import { providerLimits } from "@/platform/provider-limits";

/** A decision is a fallback away from Kimi: past this, Kimi decides instead (2026-11-29). */
export const jevTimeoutMs = 8_000;

/** Jev requests a Beijing day, all plans together: JEV_MAX_CALLS_PER_DAY, default 1000 (merlin, 2026-11-29). */
const sideBySide: Gate = { run: (task) => task(), pause: () => {} };
export const sharedJevBudget = createDailyBudget({ intervalMs: 0, dailyUnits: providerLimits.jevCallsPerDay, pauseMs: 0 }, {
  file: join(process.cwd(), ".cache", "jev-calls.json"),
  gate: sideBySide,
  label: { provider: "Jev", units: (count) => `${count} requests` },
});

const answerSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("choice"),
    choice: z.string(),
    probabilities: z.record(z.string(), z.number().min(0).max(1)),
    confidence: z.number().min(0).max(1),
  }),
  z.object({ type: z.literal("noul"), noul: z.number().min(0).max(1) }),
  z.object({
    type: z.literal("score"),
    score: z.number().min(0),
    probabilities: z.record(z.string(), z.number().min(0).max(1)),
    confidence: z.number().min(0).max(1),
  }),
]);

const responseSchema = z.object({
  model: z.string(),
  answers: z.record(z.string(), answerSchema),
  usage: z.object({ input_tokens: z.number().int().nonnegative() }).partial().optional(),
});

type JevClientOptions = {
  readonly provider: DecisionProvider;
  /** Without /v1: https://jev.bocha.cn. */
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  readonly fetcher?: typeof fetch;
  /** Null counts nothing, as the tests do. */
  readonly budget?: DailyBudget | null;
  readonly timeoutMs?: number;
};

/** Every question answered with its own type, and every choice one of that question's candidates. */
function matchesQuestions(answers: Record<string, DecisionAnswer>, questions: Readonly<Record<string, DecisionQuestion>>): boolean {
  return Object.entries(questions).every(([id, question]) => {
    const answer = answers[id];
    if (!answer || answer.type !== question.type) return false;
    if (answer.type === "score") return question.type === "score" && answer.score <= question.criteria.length - 1;
    return answer.type !== "choice" || (question.type === "choice" && Object.hasOwn(question.criteria, answer.choice));
  });
}

/**
 * What a refusal says, without what was sent: a validation error's field paths and messages
 * ("questions.s3.criteria: …"), or a short plain message; the input it may echo is left out.
 */
export function refusalDetail(text: string): string {
  try {
    const body = JSON.parse(text) as { detail?: unknown; message?: unknown; error?: unknown };
    if (Array.isArray(body.detail)) {
      return body.detail.slice(0, 3).map((item) => {
        const { loc, msg } = (item ?? {}) as { loc?: unknown; msg?: unknown };
        return `${Array.isArray(loc) ? loc.join(".") : "?"}: ${typeof msg === "string" ? msg : "?"}`;
      }).join("; ").slice(0, 300);
    }
    const nested = [body.error, body.detail].find((value): value is Record<string, unknown> => typeof value === "object" && value !== null);
    const message = [body.detail, body.message, body.error, (body as { msg?: unknown }).msg, nested?.message, nested?.msg]
      .find((value) => typeof value === "string");
    if (typeof message === "string") return message.slice(0, 160);
    // An unknown shape: its keys only, never its values, so the next refusal shows where the reason sits.
    return `keys: ${Object.keys(body).slice(0, 8).join(",")}${nested ? `; error keys: ${Object.keys(nested).slice(0, 8).join(",")}` : ""}`;
  } catch {
    return text.trim() ? `not JSON, ${text.length} characters` : "";
  }
}

/**
 * Jev's structured decision API (Bocha's bocha-jev-v1, or TypeSafe's, same protocol). One request, no
 * retry: a refusal, a timeout or an answer that does not fit is the caller's to fall back from. The
 * key is sent in the header only and never logged; neither are the questions' contents.
 */
export function createJevClient(options: JevClientOptions): TypedDecision {
  const fetcher = options.fetcher ?? fetch;
  const budget = options.budget === undefined ? sharedJevBudget : options.budget;
  const timeoutMs = options.timeoutMs ?? jevTimeoutMs;
  const url = `${options.baseUrl.replace(/\/+$/u, "")}/v1/systemone`;

  async function send(state: unknown, questions: Readonly<Record<string, DecisionQuestion>>, signal?: AbortSignal): Promise<DecisionResult> {
    const startedAt = performance.now();
    const context = { provider: options.provider, model: options.model, questions: Object.keys(questions).length };
    let response: Response;
    try {
      response = await fetcher(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${options.apiKey}`, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ model: options.model, state, questions }),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      logger.warn({ event: "decision.request.failed", ...context, durationMs: Math.round(performance.now() - startedAt), reason: timedOut ? "timeout" : "network_error" },
        "Jev request failed");
      return { ok: false, reason: timedOut ? "timeout" : "network_error" };
    }
    const durationMs = Math.round(performance.now() - startedAt);
    if (!response.ok) {
      // A refusal's own message, short, so a 422 says what Jev did not accept (live 2026-11-29); it names
      // fields, not the questions' contents, which are never logged.
      const detail = response.status >= 400 && response.status < 500
        ? refusalDetail(await response.text().catch(() => ""))
        : (await response.body?.cancel().catch(() => undefined), "");
      const reason = [429, 503, 529].includes(response.status) ? "rate_limited" as const : "http_error" as const;
      logger.warn({ event: "decision.request.failed", ...context, durationMs, status: response.status, reason, ...(detail ? { detail } : {}) }, "Jev request refused");
      return { ok: false, reason, status: response.status };
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return { ok: false, reason: "invalid_response" };
    }
    const parsed = responseSchema.safeParse(body);
    if (!parsed.success || !matchesQuestions(parsed.data.answers, questions)) {
      logger.warn({ event: "decision.request.failed", ...context, durationMs, reason: "invalid_response" }, "Jev answer did not fit the questions");
      return { ok: false, reason: "invalid_response" };
    }
    const inputTokens = parsed.data.usage?.input_tokens ?? 0;
    logger.info({ event: "decision.request.completed", ...context, model: parsed.data.model, durationMs, inputTokens }, "Jev request completed");
    return { ok: true, answers: new Map(Object.entries(parsed.data.answers)), inputTokens };
  }

  return {
    provider: options.provider,
    model: options.model,
    async decide(state, questions, signal) {
      // Split by Jev's expanded size, not by count (live 2026-11-30); the parts go side by side, and
      // one failed part fails the whole decision, which the caller falls back from as before.
      const groups = splitBySize(state, questions);
      if (groups === null) {
        logger.warn({ event: "decision.request.too_large", provider: options.provider, questions: Object.keys(questions).length },
          "Jev request too large for one question; not sent");
        return { ok: false, reason: "too_large" };
      }
      const one = async (group: Readonly<Record<string, DecisionQuestion>>): Promise<DecisionResult> => {
        if (!budget) return send(state, group, signal);
        const counted = await budget.run(1, () => send(state, group, signal));
        return counted.ok ? counted.value : { ok: false, reason: "daily_limit" };
      };
      const results = await Promise.all(groups.map(one));
      const failed = results.find((result) => !result.ok);
      if (failed) return failed;
      const answers = new Map<string, DecisionAnswer>();
      let inputTokens = 0;
      for (const result of results) {
        if (!result.ok) continue;
        for (const [id, answer] of result.answers) answers.set(id, answer);
        inputTokens += result.inputTokens;
      }
      return { ok: true, answers, inputTokens };
    },
  };
}
