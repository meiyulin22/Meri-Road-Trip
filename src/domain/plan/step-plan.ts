import { z } from "zod";

/**
 * The step list of the Plan-and-Execute planner (P1, 2026-11-29). After research Kimi writes which
 * tools to run and in what order, as phases whose tools run at the same time; code checks the list
 * against the rules here, runs it, and asks Kimi again only at a checkpoint (a step failed, days were
 * left empty or a named spot unscheduled, a stop still closed after the check). Code keeps the
 * order the data needs and every step the workflow has, so a plan is never thinner than the
 * workflow's; what Kimi decides is which city to research more, how to group the steps, and how to
 * recover at a checkpoint.
 */

export const planTools = [
  "research_more", "plan_route", "plan_days", "verify", "transport", "drive", "outfits", "stays", "food",
] as const;
export type PlanTool = (typeof planTools)[number];

/** One tool call; a city for research_more (which city) and plan_days (redraw only that city's days). */
export type PlanAction = { readonly tool: PlanTool; readonly city: string | null };
/** Tools in one phase run at the same time; the next phase waits for all of them. */
export type PlanPhase = readonly PlanAction[];

export const stepPlanSchema = z.object({
  phases: z.array(z.array(z.object({ tool: z.enum(planTools), city: z.string().nullable() })).min(1)).min(1).max(12),
  /** One sentence on why this order, for the progress line. */
  reason: z.string(),
});
export type StepPlan = { readonly phases: readonly PlanPhase[]; readonly reason: string };

/** Research again for at most this many cities a run. */
export const maxResearchMore = 2;
/** Kimi is asked again at most this many times a run; then the rest runs in the fixed order. */
export const maxReplans = 2;

/** What code knows when it checks a list: what is done, which cities may be researched again. */
export type PlanContext = {
  readonly done: ReadonlySet<PlanTool>;
  /** Cities whose research was thin (partial, unavailable, deferred, or too few cards), not yet researched again. */
  readonly thinCities: readonly string[];
  readonly researchMoreLeft: number;
  /** The routed cities once the route is made, else null. */
  readonly routed: readonly string[] | null;
};

/** The tools every plan must run once, as the workflow does; research_more is the only optional one. */
const coreTools: readonly PlanTool[] = ["plan_route", "plan_days", "verify", "transport", "drive", "outfits", "stays", "food"];

/** What each tool needs to have run before it, in an earlier phase. */
const needs: Readonly<Record<PlanTool, readonly PlanTool[]>> = {
  research_more: [],
  plan_route: [],
  plan_days: ["plan_route"],
  verify: ["plan_days"],
  // Only the route's days and cities: it can run beside the days or the check.
  transport: ["plan_route"],
  // The days are fitted to the tickets before the roads (C2), so the transport comes first.
  drive: ["verify", "transport"],
  outfits: ["drive"],
  stays: ["drive"],
  food: ["drive"],
};

/** The tools that must come after every plan_days in the list, since they read the final days. */
const afterDays: readonly PlanTool[] = ["verify", "drive", "outfits", "stays", "food"];

const label = ({ tool, city }: PlanAction) => (city ? `${tool}(${city})` : tool);

/**
 * The problems with a list, each a sentence Kimi can act on; none means code runs it. Checked: each
 * tool's needs in an earlier phase or already done; research_more only for a thin city, once each,
 * within the run's budget, and before the route or followed by that city's plan_days; every core
 * tool not done yet appears once (plan_days may appear again for a city to redraw it); and after
 * any plan_days, the check and everything after it run again.
 */
export function planProblems(plan: StepPlan, context: PlanContext): string[] {
  const problems: string[] = [];
  const phaseOf = new Map<PlanTool, number[]>();
  plan.phases.forEach((phase, index) => {
    for (const { tool } of phase) phaseOf.set(tool, [...(phaseOf.get(tool) ?? []), index]);
  });
  const first = (tool: PlanTool) => phaseOf.get(tool)?.[0] ?? null;
  const last = (tool: PlanTool) => phaseOf.get(tool)?.at(-1) ?? null;

  plan.phases.forEach((phase, index) => {
    for (const action of phase) {
      for (const need of needs[action.tool]) {
        const ready = context.done.has(need) || (first(need) !== null && (first(need) as number) < index);
        if (!ready) problems.push(`${label(action)} needs ${need} in an earlier phase.`);
      }
    }
  });

  const researched = plan.phases.flat().filter(({ tool }) => tool === "research_more");
  if (researched.length > context.researchMoreLeft) {
    problems.push(`research_more can run ${context.researchMoreLeft} more time(s) in this run.`);
  }
  const seen = new Set<string>();
  plan.phases.forEach((phase, index) => {
    for (const action of phase.filter(({ tool }) => tool === "research_more")) {
      if (!action.city || !context.thinCities.includes(action.city)) {
        problems.push(`research_more(${action.city ?? ""}) is only for a city with thin research: ${context.thinCities.join(", ") || "none"}.`);
        continue;
      }
      if (seen.has(action.city)) problems.push(`research_more(${action.city}) appears twice.`);
      seen.add(action.city);
      const routeLater = !context.done.has("plan_route") && (first("plan_route") ?? -1) > index;
      const redrawLater = plan.phases.slice(index + 1).flat().some(({ tool, city }) => tool === "plan_days" && (city === null || city === action.city));
      if (!routeLater && !redrawLater) problems.push(`research_more(${action.city}) must come before plan_route, or be followed by plan_days(${action.city}).`);
      if (context.routed && !context.routed.includes(action.city)) problems.push(`${action.city} is not on the route.`);
    }
  });

  for (const action of plan.phases.flat().filter(({ tool }) => tool === "plan_days")) {
    if (action.city && context.routed && !context.routed.includes(action.city)) problems.push(`plan_days(${action.city}): ${action.city} is not on the route.`);
    if (action.city && !context.done.has("plan_days") && !plan.phases.flat().some(({ tool, city }) => tool === "plan_days" && city === null)) {
      problems.push(`plan_days(${action.city}) redraws one city; the first plan_days has no city.`);
    }
  }

  for (const tool of coreTools) {
    const count = phaseOf.get(tool)?.length ?? 0;
    const again = tool === "plan_days" || tool === "verify";
    if (!context.done.has(tool) && count === 0) problems.push(`${tool} is missing.`);
    if (count > 1 && !again) problems.push(`${tool} appears more than once.`);
  }
  if (phaseOf.get("plan_route") && context.done.has("plan_route")) problems.push("plan_route is already done.");

  // After the last plan_days, the steps that read the final days run (again).
  const lastDays = last("plan_days");
  if (lastDays !== null) {
    for (const tool of afterDays) {
      const after = last(tool);
      if (after === null || after <= lastDays) problems.push(`${tool} must run after the last plan_days.`);
    }
  }
  return [...new Set(problems)];
}

/**
 * The workflow's own order for what is not done yet: what runs when Kimi's list fails twice, and the
 * rest of a run once the replans are used up. A redraw always runs the check and what follows again.
 */
export function fixedPlan(done: ReadonlySet<PlanTool>, redraw: readonly string[] = []): StepPlan {
  const redone = new Set(redraw.length > 0 ? afterDays : []);
  const todo = (tool: PlanTool) => !done.has(tool) || redone.has(tool);
  const phases: PlanAction[][] = [
    done.has("plan_route") ? [] : [{ tool: "plan_route", city: null }],
    done.has("plan_days")
      ? redraw.map((city) => ({ tool: "plan_days" as const, city }))
      : [{ tool: "plan_days", city: null }],
    [...(todo("verify") ? [{ tool: "verify" as const, city: null }] : []), ...(done.has("transport") ? [] : [{ tool: "transport" as const, city: null }])],
    todo("drive") ? [{ tool: "drive", city: null }] : [],
    (["outfits", "stays", "food"] as const).filter(todo).map((tool) => ({ tool, city: null })),
  ];
  return { phases: phases.filter((phase) => phase.length > 0), reason: "fixed" };
}

/** Why a run asks Kimi again. */
export type Checkpoint =
  | { readonly kind: "step_failed"; readonly tool: PlanTool }
  | { readonly kind: "days_left_open"; readonly cities: readonly string[]; readonly emptyDays: number; readonly unscheduled: readonly string[] }
  | { readonly kind: "still_closed"; readonly cities: readonly string[]; readonly stops: number };
