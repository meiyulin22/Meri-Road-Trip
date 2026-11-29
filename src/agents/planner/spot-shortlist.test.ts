import assert from "node:assert/strict";
import test from "node:test";

import type { DecisionQuestion, DecisionResult } from "@/domain/decision/typed-decision";
import type { DayFrame } from "@/domain/plan/plan-draft";

import { fiveDays, handoff, card } from "./plan-test-fixtures";
import { candidatesFor, shortlistSpots } from "./spot-shortlist";

const frames: DayFrame[] = [1, 2].map((day) => ({ day, date: null, province: "云南省", city: "丽江市", arrivingFrom: null, focus: null, theme: null }));
const cards = ["黑龙潭", "玉龙雪山", "丽江古城", "蓝月谷", "束河古镇", "拉市海", "白沙古镇", "玉水寨", "文笔山", "观音峡"].map((name, at) => card(name, at === 0, at));
const cities = [{ province: "云南省", city: "丽江市", cards }];

function scoring(score: (questions: Readonly<Record<string, DecisionQuestion>>) => DecisionResult) {
  const sent: Readonly<Record<string, DecisionQuestion>>[] = [];
  return { sent, decider: { client: { provider: "bocha-jev" as const, model: "test", decide: async (_state: unknown, questions: Readonly<Record<string, DecisionQuestion>>) => {
    sent.push(questions);
    return score(questions);
  } } } };
}
const byName = (scores: Record<string, number>) => (questions: Readonly<Record<string, DecisionQuestion>>): DecisionResult => ({
  ok: true, inputTokens: 1_200,
  answers: new Map(Object.entries(questions).map(([id, question]) => {
    const name = Object.keys(scores).find((spot) => question.instructions.includes(`"name":"${spot}"`)) ?? "";
    return [id, { type: "score" as const, score: scores[name] ?? 0, probabilities: {}, confidence: 0.7 }];
  })),
});

test("with preferences, Jev scores the candidates and the Plan Agent gets the best plus the named spot (J2)", async () => {
  const jev = scoring(byName({ 玉龙雪山: 4, 蓝月谷: 3.8, 拉市海: 3, 文笔山: 2.9, 观音峡: 2.8 }));
  // Two days at three stops: capacity 6, plus slack 2 = 8 of the 10.
  const outcome = await shortlistSpots(handoff(["丽江市"], fiveDays), frames, cities, 3, jev.decider);
  assert.equal(jev.sent.length, 1);
  assert.equal(Object.keys(jev.sent[0]).length, 9);
  const list = candidatesFor(outcome, "云南省", "丽江市", cards).map(({ name }) => name);
  assert.equal(list.length, 8);
  assert.ok(list.includes("黑龙潭"));
  // The four unscored tie at 0 and keep the research order: 丽江古城 and 束河古镇 stay, the last two go.
  assert.ok(!list.includes("白沙古镇") && !list.includes("玉水寨"));
  assert.deepEqual([outcome.decision.engine, outcome.decision.kept, outcome.decision.dropped], ["bocha-jev", 8, 2]);
});

test("no preferences, no decider or a failed request: every candidate stays and the reason is kept", async () => {
  const quiet = scoring(byName({}));
  const none = await shortlistSpots({ ...handoff(["丽江市"], fiveDays), preferences: [] }, frames, cities, 3, quiet.decider);
  assert.equal(quiet.sent.length, 0);
  assert.equal(candidatesFor(none, "云南省", "丽江市", cards).length, 10);
  assert.equal((await shortlistSpots(handoff(["丽江市"], fiveDays), frames, cities, 3, undefined)).decision.engine, "none");
  const failed = await shortlistSpots(handoff(["丽江市"], fiveDays), frames, cities, 3, scoring(() => ({ ok: false, reason: "timeout" })).decider);
  assert.deepEqual([failed.decision.engine, failed.decision.fallback], ["kimi", "timeout"]);
  assert.equal(candidatesFor(failed, "云南省", "丽江市", cards).length, 10);
});

test("a city its days can already hold is not scored", async () => {
  const jev = scoring(byName({}));
  const outcome = await shortlistSpots(handoff(["丽江市"], fiveDays), frames, [{ province: "云南省", city: "丽江市", cards: cards.slice(0, 8) }], 3, jev.decider);
  assert.equal(jev.sent.length, 0);
  assert.equal(outcome.decision.engine, "none");
});
