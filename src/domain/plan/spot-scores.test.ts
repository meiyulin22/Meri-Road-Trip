import assert from "node:assert/strict";
import test from "node:test";

import type { DecisionAnswer } from "@/domain/decision/typed-decision";

import type { SpotCard } from "./spot-card";
import { fitLevels, needsShortlist, readSpotScores, type ScoredCity, shortlist, spotScoreRequest } from "./spot-scores";

const spot = (name: string, overrides: Partial<SpotCard> = {}): SpotCard => ({
  id: `id-${name}`, province: "云南省", city: "丽江市", name, requested: false,
  location: null, opening: null, reservation: null, setting: null, walking: null, suggestedDuration: null,
  mapCheck: { status: "located", district: "古城区", point: null },
  catalog: { id: `spot_${name}`, summary: `${name}的介绍`, highlights: ["看点"] },
  ...overrides,
});
const city = (cards: SpotCard[], capacity = 3, poorWeather = false): ScoredCity => ({ key: "云南省|丽江市", cards, capacity, poorWeather });
const names = (cards: readonly SpotCard[]) => cards.map(({ name }) => name);
const scored = (entries: [string, number][]) => new Map(entries.map(([name, score]) => [`id-${name}`, score]));

test("a city is scored only when it has more candidates than its days can hold, plus the slack", () => {
  assert.equal(needsShortlist(city([spot("a"), spot("b"), spot("c"), spot("d"), spot("e")])), false);
  assert.equal(needsShortlist(city([spot("a"), spot("b"), spot("c"), spot("d"), spot("e"), spot("f")])), true);
});

test("one score question a candidate, the named spots left out; batches of 32", () => {
  const cards = [spot("雪山", { requested: true }), ...Array.from({ length: 40 }, (_, at) => spot(`s${at}`))];
  const request = spotScoreRequest([city(cards, 3)], [{ kind: "interest", quote: "想看雪山" }]);
  assert.equal(request.asked.size, 40);
  assert.deepEqual(request.batches.map((batch) => Object.keys(batch).length), [32, 8]);
  const first = request.batches[0].q1;
  assert.equal(first.type, "score");
  assert.deepEqual(first.criteria, fitLevels);
  assert.match(first.instructions, /s0的介绍/u);
  assert.equal([...request.asked.values()].includes("id-雪山"), false);
});

test("the shortlist keeps named spots, the best scores up to capacity plus slack, in the research order", () => {
  const cards = ["a", "b", "c", "d", "e", "f", "g"].map((name) => spot(name, name === "g" ? { requested: true } : {}));
  const list = shortlist(city(cards, 2), scored([["a", 0.5], ["b", 3.9], ["c", 1], ["d", 3.2], ["e", 2.5], ["f", 0]]));
  // Capacity 2 + slack 2 = 4: the named g, then b, d, e by score, shown in their own order.
  assert.deepEqual(names(list), ["b", "d", "e", "g"]);
});

test("a poor-weather city keeps two indoor spots even when they score low", () => {
  const cards = ["a", "b", "c", "d", "e", "f", "g"].map((name) => spot(name, { outdoor: !["f", "g"].includes(name) }));
  const list = shortlist(city(cards, 2, true), scored([["a", 4], ["b", 4], ["c", 4], ["d", 4], ["e", 3], ["f", 0], ["g", 0]]));
  assert.deepEqual(names(list), ["a", "b", "c", "d", "f", "g"]);
});

test("an unasked card is kept; any missing or wrong answer means no scores at all", () => {
  const cards = ["a", "b", "c", "d", "e", "f"].map((name) => spot(name));
    // Capacity 1 + slack 2: the three cards nobody scored fill it before any scored one.
  assert.deepEqual(names(shortlist(city(cards, 1), scored([["a", 1], ["b", 2], ["c", 3]]))), ["d", "e", "f"]);
  const asked = new Map([["q1", "id-a"], ["q2", "id-b"]]);
  const score = (value: number): DecisionAnswer => ({ type: "score", score: value, probabilities: {}, confidence: 0.6 });
  assert.deepEqual(readSpotScores(asked, new Map([["q1", score(3)], ["q2", score(1)]])), new Map([["id-a", 3], ["id-b", 1]]));
  assert.equal(readSpotScores(asked, new Map([["q1", score(3)]])), null);
  assert.equal(readSpotScores(asked, new Map<string, DecisionAnswer>([["q1", score(3)], ["q2", { type: "noul", noul: 0.5 }]])), null);
});
