import { type DecisionAnswer, type DecisionTrace, noDecision } from "@/domain/decision/typed-decision";
import type { DayFrame } from "@/domain/plan/plan-draft";
import type { PlanHandoff } from "@/domain/plan/plan-handoff";
import { poorDaysOf } from "@/domain/plan/plan-weather";
import type { SpotCard } from "@/domain/plan/spot-card";
import { readSpotScores, type ScoredCity, shortlist, spotScoreRequest } from "@/domain/plan/spot-scores";
import type { SpotDecider } from "@/platform/decision/decision-from-environment";
import { logger } from "@/platform/observability/logger";

export type CityCandidates = { readonly province: string; readonly city: string; readonly cards: readonly SpotCard[] };

export type ShortlistOutcome = {
  /** Each city's candidates for the Plan Agent by "province|city"; a city left out keeps all of its own. */
  readonly lists: ReadonlyMap<string, readonly SpotCard[]>;
  readonly decision: DecisionTrace & { readonly kept: number; readonly dropped: number };
};

const cityKey = (province: string, city: string) => `${province}|${city}`;

/**
 * Jev's scores for the routed cities' candidates (J2), as shortlists for the Plan Agent's days. Only
 * with preferences; one request a batch of 32 questions, sent side by side; any failure keeps every
 * candidate, and the reason goes in the trace.
 */
export async function shortlistSpots(
  handoff: PlanHandoff,
  frames: readonly DayFrame[],
  cities: readonly CityCandidates[],
  maxStops: number,
  decider: SpotDecider | undefined,
): Promise<ShortlistOutcome> {
  const none: ShortlistOutcome = { lists: new Map(), decision: { ...noDecision, kept: 0, dropped: 0 } };
  if (!decider || handoff.preferences.length === 0) return none;
  const scored: ScoredCity[] = cities.map(({ province, city, cards }) => {
    const own = frames.filter((frame) => frame.province === province && frame.city === city);
    return { key: cityKey(province, city), cards, capacity: own.length * maxStops, poorWeather: cards.some((card) => poorDaysOf(card, own).length > 0) };
  });
  const request = spotScoreRequest(scored, handoff.preferences);
  if (request.batches.length === 0) return none;

  const startedAt = performance.now();
  const results = await Promise.all(request.batches.map((questions) => decider.client.decide(request.state, questions)));
  const durationMs = Math.round(performance.now() - startedAt);
  const failed = results.find((result) => !result.ok);
  const inputTokens = results.reduce((sum, result) => sum + (result.ok ? result.inputTokens : 0), 0);
  const answers = new Map<string, DecisionAnswer>(results.flatMap((result) => (result.ok ? [...result.answers] : [])));
  const scores = failed ? null : readSpotScores(request.asked, answers);
  if (!scores) {
    const decision = { engine: "kimi" as const, durationMs, fallback: failed && !failed.ok ? failed.reason : "invalid_answer", lowestConfidence: null, jevInputTokens: inputTokens, kept: 0, dropped: 0 };
    logger.info({ event: "spots.decision", ...decision }, "Spot scores not used; the Plan Agent sees every candidate");
    return { lists: new Map(), decision };
  }

  const lists = new Map(scored.map((city) => [city.key, shortlist(city, scores)] as const));
  const before = scored.reduce((sum, city) => sum + city.cards.length, 0);
  const kept = [...lists.values()].reduce((sum, list) => sum + list.length, 0);
  const confidences = [...answers.values()].flatMap((answer) => (answer.type === "score" ? [answer.confidence] : []));
  const decision = {
    engine: decider.client.provider, durationMs, fallback: null,
    lowestConfidence: confidences.length > 0 ? Math.min(...confidences) : null, jevInputTokens: inputTokens,
    kept, dropped: before - kept,
  };
  logger.info({ event: "spots.decision", ...decision }, "Spot candidates shortlisted");
  return { lists, decision };
}

/** The shortlist for one city, or its own candidates when it has none. */
export function candidatesFor(outcome: ShortlistOutcome, province: string, city: string, cards: readonly SpotCard[]): readonly SpotCard[] {
  return outcome.lists.get(cityKey(province, city)) ?? cards;
}
