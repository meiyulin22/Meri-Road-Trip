import assert from "node:assert/strict";
import test from "node:test";

import { plannerModeOf } from "./plan-run";
import { fixedPlan, type PlanAction, type PlanContext, planProblems, type PlanTool } from "./step-plan";

const step = (tool: PlanTool, city: string | null = null): PlanAction => ({ tool, city });
const fresh: PlanContext = { done: new Set(), thinCities: ["大理"], researchMoreLeft: 2, routed: null };
const workflowOrder = [
  [step("plan_route")], [step("plan_days")], [step("verify"), step("transport")], [step("drive")],
  [step("outfits"), step("stays"), step("food")],
];

test("the workflow's own order is a valid list, and is what the fixed plan gives from the start", () => {
  assert.deepEqual(planProblems({ phases: workflowOrder, reason: "" }, fresh), []);
  assert.deepEqual(fixedPlan(new Set()).phases, workflowOrder);
});

test("Kimi may research a thin city first and group the steps its own way", () => {
  const phases = [
    [step("research_more", "大理")], [step("plan_route")], [step("plan_days"), step("transport")],
    [step("verify")], [step("drive")], [step("food")], [step("outfits"), step("stays")],
  ];
  assert.deepEqual(planProblems({ phases, reason: "" }, fresh), []);
});

test("a step before what it needs, a missing step, or a step twice is sent back with what to fix", () => {
  const problems = planProblems({ phases: [
    [step("plan_route"), step("plan_days")], [step("verify")], [step("drive"), step("drive")], [step("outfits"), step("stays")],
  ], reason: "" }, fresh);
  assert.ok(problems.includes("plan_days needs plan_route in an earlier phase."));
  assert.ok(problems.includes("transport is missing."));
  assert.ok(problems.includes("food is missing."));
  assert.ok(problems.includes("drive appears more than once."));
});

test("research_more only for a thin city, within the budget, before the route or followed by that city's days", () => {
  const rest = workflowOrder.slice(1);
  assert.ok(planProblems({ phases: [[step("research_more", "丽江")], ...workflowOrder], reason: "" }, fresh)
    .some((problem) => problem.startsWith("research_more(丽江) is only for a city with thin research")));
  assert.ok(planProblems({ phases: [[step("research_more", "大理")], ...workflowOrder], reason: "" }, { ...fresh, researchMoreLeft: 0 })
    .includes("research_more can run 0 more time(s) in this run."));
  // After the route, at a checkpoint: research it, then redraw its days and run everything after again.
  const routed: PlanContext = { done: new Set(["plan_route", "plan_days", "transport"]), thinCities: ["大理"], researchMoreLeft: 2, routed: ["丽江", "大理"] };
  assert.deepEqual(planProblems({ phases: [[step("research_more", "大理")], [step("plan_days", "大理")], ...rest.slice(1).map((phase) => phase.filter(({ tool }) => tool !== "transport"))], reason: "" }, routed), []);
  assert.ok(planProblems({ phases: [[step("research_more", "大理")], [step("verify")], [step("drive")], [step("outfits"), step("stays"), step("food")]], reason: "" }, routed)
    .includes("research_more(大理) must come before plan_route, or be followed by plan_days(大理)."));
});

test("after a redraw the check and everything after it run again", () => {
  const routed: PlanContext = { done: new Set(["plan_route", "plan_days", "verify", "transport"]), thinCities: [], researchMoreLeft: 2, routed: ["丽江", "大理"] };
  assert.ok(planProblems({ phases: [[step("plan_days", "大理")], [step("drive")], [step("outfits"), step("stays"), step("food")]], reason: "" }, routed)
    .includes("verify must run after the last plan_days."));
  assert.ok(planProblems({ phases: [[step("plan_days", "西安")], [step("verify")], [step("drive")], [step("outfits"), step("stays"), step("food")]], reason: "" }, routed)
    .includes("plan_days(西安): 西安 is not on the route."));
  assert.deepEqual(fixedPlan(routed.done, ["大理"]).phases, [
    [step("plan_days", "大理")], [step("verify")], [step("drive")], [step("outfits"), step("stays"), step("food")],
  ]);
});

test("PLANNER_MODE reads workflow or plan-execute; anything else is no mode, so the workflow runs", () => {
  assert.equal(plannerModeOf(" Plan-Execute "), "plan-execute");
  assert.equal(plannerModeOf("workflow"), "workflow");
  assert.equal(plannerModeOf("react"), null);
  assert.equal(plannerModeOf(undefined), null);
});
