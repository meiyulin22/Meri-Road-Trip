import type { DecisionAnswer, ScoreQuestion } from "@/domain/decision/typed-decision";

import type { SpotCard } from "./spot-card";

/**
 * Scoring a city's candidates before the Plan Agent arranges its days (Jev, J2, agreed with merlin
 * 2026-11-29). Only with preferences to score against: Jev rates how well each candidate fits them,
 * code keeps the best few (every spot the traveller named, a little slack, and indoor spots when a
 * day may be poor), and Kimi arranges the days from the shorter list. The repair after the second
 * round still sees every candidate, so a closed spot can be replaced from the full list. Any failure
 * leaves every candidate, as before.
 */

/** Lowest first, as the score question wants them. */
export const fitLevels = ["完全不符合", "不太符合", "一般", "比较符合", "非常符合"] as const;
/** Candidates kept beyond what the days can hold, so the Plan Agent still has a choice. */
export const shortlistSlack = 2;
/** Indoor candidates kept, when a day of the city may be poor, so a rainy day has somewhere to go. */
export const indoorKept = 2;
/** The provider's limit of questions a request. */
const questionsPerRequest = 32;
const maxNoteCharacters = 160;

export type ScoredCity = {
  /** "province|city", as the step keys cities. */
  readonly key: string;
  readonly cards: readonly SpotCard[];
  /** How many candidates the city's days can hold: days × stops a day. */
  readonly capacity: number;
  /** A day of the city has a forecast poor for outdoor spots. */
  readonly poorWeather: boolean;
};

/** What Jev reads about one candidate: what the place is, never a fact it could take as checked. */
function spotFacts(card: SpotCard): Record<string, unknown> {
  const note = card.catalog
    ? [card.catalog.summary, ...card.catalog.highlights].join(" ")
    : [card.setting?.quote, card.walking?.quote].filter(Boolean).join(" ");
  return {
    name: card.name,
    city: card.city,
    district: card.mapCheck.status === "located" ? card.mapCheck.district : null,
    outdoor: card.outdoor ?? null,
    note: note.slice(0, maxNoteCharacters) || null,
  };
}

function scoreQuestion(card: SpotCard): ScoreQuestion {
  return {
    type: "score",
    instructions: `景点：${JSON.stringify(spotFacts(card))}。按旅行者的偏好，这个景点有多符合？只看偏好和景点本身，不考虑天气、开放时间和路程。`,
    criteria: fitLevels,
  };
}

/** Whether the city's candidates are worth scoring: more than its days can hold, plus the slack. */
export function needsShortlist(city: ScoredCity): boolean {
  return city.cards.length > city.capacity + shortlistSlack;
}

export type SpotScoreRequest = {
  readonly state: { readonly preferences: readonly { readonly kind: string; readonly quote: string }[] };
  /** At most 32 questions each; sent side by side. */
  readonly batches: readonly Readonly<Record<string, ScoreQuestion>>[];
  /** Question ID → card ID. */
  readonly asked: ReadonlyMap<string, string>;
};

/** One question a candidate that is not named by the traveller, for the cities worth scoring. */
export function spotScoreRequest(cities: readonly ScoredCity[], preferences: readonly { kind: string; quote: string }[]): SpotScoreRequest {
  const asked = new Map<string, string>();
  const questions: [string, ScoreQuestion][] = [];
  for (const city of cities.filter(needsShortlist)) {
    for (const card of city.cards) {
      // A spot the traveller named is kept whatever it scores, so it is not asked about.
      if (card.requested) continue;
      const id = `q${asked.size + 1}`;
      asked.set(id, card.id);
      questions.push([id, scoreQuestion(card)]);
    }
  }
  const batches: Record<string, ScoreQuestion>[] = [];
  for (let start = 0; start < questions.length; start += questionsPerRequest) {
    batches.push(Object.fromEntries(questions.slice(start, start + questionsPerRequest)));
  }
  return { state: { preferences: preferences.map(({ kind, quote }) => ({ kind, quote: quote.slice(0, 160) })) }, batches, asked };
}

/** Each asked card's score, or null when any answer is missing or not a score. */
export function readSpotScores(asked: ReadonlyMap<string, string>, answers: ReadonlyMap<string, DecisionAnswer>): ReadonlyMap<string, number> | null {
  const scores = new Map<string, number>();
  for (const [questionId, cardId] of asked) {
    const answer = answers.get(questionId);
    if (!answer || answer.type !== "score") return null;
    scores.set(cardId, answer.score);
  }
  return scores;
}

/**
 * The city's shortlist, in the candidates' own order: every named spot, then the best scored up to
 * capacity plus slack, then indoor spots up to `indoorKept` when a day may be poor. A card without a
 * score (not asked) is kept, so nothing is dropped on a missing answer.
 */
export function shortlist(city: ScoredCity, scores: ReadonlyMap<string, number>): readonly SpotCard[] {
  if (!needsShortlist(city)) return city.cards;
  const keep = new Set(city.cards.filter((card) => card.requested || !scores.has(card.id)).map(({ id }) => id));
  const ranked = city.cards
    .filter((card) => !keep.has(card.id))
    .map((card, at) => ({ card, at, score: scores.get(card.id) ?? 0 }))
    // Ties keep the research order, which is already the catalog's preference and popularity order.
    .sort((left, right) => right.score - left.score || left.at - right.at);
  for (const { card } of ranked) {
    if (keep.size >= city.capacity + shortlistSlack) break;
    keep.add(card.id);
  }
  if (city.poorWeather) {
    const indoorKeptNow = city.cards.filter((card) => keep.has(card.id) && card.outdoor === false).length;
    const moreIndoor = ranked.filter(({ card }) => !keep.has(card.id) && card.outdoor === false).slice(0, Math.max(0, indoorKept - indoorKeptNow));
    for (const { card } of moreIndoor) keep.add(card.id);
  }
  return city.cards.filter(({ id }) => keep.has(id));
}
