import assert from "node:assert/strict";
import test from "node:test";

import type { DecisionAnswer } from "@/domain/decision/typed-decision";

import { dietPreferences, dishConflictRequest, readDishConflicts } from "./dish-filter";

const dish = (name: string) => ({ id: `dish_${name}`, name, summary: `${name}的说明`, sourceCount: 1 });
const diet = { kind: "diet", quote: "不吃辣" };

test("only diet and avoid preferences count; without one nothing is asked", () => {
  assert.deepEqual(dietPreferences([{ kind: "walking", quote: "少走路" }, diet, { kind: "avoid", quote: "不要海鲜" }]).map(({ kind }) => kind), ["diet", "avoid"]);
  assert.equal(dishConflictRequest([dish("酸汤鱼")], [{ kind: "walking", quote: "少走路" }]).asked.size, 0);
});

test("one yes/no question a dish, with its name and note, and only the diet quotes in the state", () => {
  const request = dishConflictRequest([dish("酸汤鱼"), dish("米豆腐")], [diet, { kind: "walking", quote: "少走路" }]);
  assert.deepEqual([...request.asked], [["d1", "dish_酸汤鱼"], ["d2", "dish_米豆腐"]]);
  assert.equal(request.questions.d1.type, "noul");
  assert.match(request.questions.d1.instructions, /^菜：酸汤鱼（酸汤鱼的说明）/u);
  assert.deepEqual(request.state.preferences, [diet]);
});

test("a likely clash is left out; a missing or wrong answer means none are", () => {
  const asked = new Map([["d1", "dish_a"], ["d2", "dish_b"], ["d3", "dish_c"]]);
  const noul = (value: number): DecisionAnswer => ({ type: "noul", noul: value });
  assert.deepEqual(readDishConflicts(asked, new Map([["d1", noul(0.9)], ["d2", noul(0.5)], ["d3", noul(0.49)]]), 0.5), new Set(["dish_a", "dish_b"]));
  assert.equal(readDishConflicts(asked, new Map([["d1", noul(0.9)]]), 0.5), null);
  assert.equal(readDishConflicts(asked, new Map<string, DecisionAnswer>([["d1", noul(0.9)], ["d2", noul(0.1)], ["d3", { type: "choice", choice: "x", probabilities: {}, confidence: 1 }]]), 0.5), null);
});
