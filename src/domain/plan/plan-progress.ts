import { z } from "zod";

import { maxPreferenceLabelLength, paceDirections, preferenceKinds } from "./trip-preference";
import { planTools } from "./step-plan";
import { tripFacts } from "./trip-facts";
import { cityFoodSchema, cityStaySchema, dayOutfitSchema, placeImageSchema, planDaySchema, planRouteSchema, spotCardSchema, stopCheckSchema } from "./plan-draft-response";

/**
 * The stages of a plan run, in the order the plan page shows them. Each is one step of
 * the plan-generation workflow; the page renders its own words for them, in zh or en. The planner
 * stage, Meri's step list, runs only with PLANNER_MODE=plan-execute (P1), and the page hides it otherwise.
 */
export const planStages = ["scope", "research", "map", "planner", "route", "transfers", "days", "verify", "drive", "outfit", "stays", "food", "photos", "save"] as const;
export type PlanStage = (typeof planStages)[number];

const count = z.number().int().nonnegative();
const name = z.string().min(1);

/**
 * What a running stage is doing right now, as data. Only real work produces one: a
 * search sent, a spot looked up, a model call started. A single long model call has no
 * inner progress, so it is one activity until it returns.
 */
export const planActivitySchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("nominating"), city: name }),
  /** The city's spots taken from Meri's catalog instead of a discovery search (RAG step 2). */
  z.strictObject({ kind: z.literal("catalog"), city: name, spots: count }),
  z.strictObject({ kind: z.literal("searching"), city: name, names: z.array(name), done: count, total: count }),
  z.strictObject({ kind: z.literal("reviewing"), city: name, sources: count }),
  z.strictObject({ kind: z.literal("extracting"), city: name, sources: count }),
  z.strictObject({ kind: z.literal("locating"), city: name, spot: name, done: count, total: count }),
  /** One city's weather asked of Open-Meteo, for this many points (1.2117). */
  z.strictObject({ kind: z.literal("forecasting"), city: name, points: count }),
  z.strictObject({ kind: z.literal("routing"), cities: count, days: count, attempt: count }),
  z.strictObject({ kind: z.literal("drafting"), city: name, days: z.array(z.number().int().positive()), attempt: count }),
  z.strictObject({ kind: z.literal("verifying"), city: name, spot: name, done: count, total: count }),
  z.strictObject({ kind: z.literal("repairing"), days: z.array(z.number().int().positive()), round: count }),
  /** One city's hotel search sent to RollingGo (1.2117 stays). */
  z.strictObject({ kind: z.literal("hotels"), city: name, near: name, done: count, total: count }),
  /** One city's food searched (1.2117 food). */
  z.strictObject({ kind: z.literal("food"), city: name, done: count, total: count }),
  /** One drive leg looked up or remembered (1.2102), between stops or, in transfers, between cities (1.2106). */
  z.strictObject({ kind: z.literal("driving"), from: name, to: name, done: count, total: count }),
  /** One train search between two cities sent to 12306 (1.2108). */
  z.strictObject({ kind: z.literal("trains"), from: name, to: name, done: count, total: count }),
  /** One flight fare search sent to VariFlight (1.2111). */
  z.strictObject({ kind: z.literal("flights"), from: name, to: name, done: count, total: count }),
  /** Kimi writing the step list (P1): the first list is version 0, each replan one more. */
  z.strictObject({ kind: z.literal("step_planning"), version: count, attempt: count }),
]);
export type PlanActivity = z.output<typeof planActivitySchema>;

const cityStatus = z.enum(["ready", "partial", "unavailable", "deferred"]);

/** The workflow steps that may pause to ask the traveller. */
export const questionSteps = ["plan-route", "transfer-legs", "trip-facts"] as const;
export type QuestionStep = (typeof questionSteps)[number];

/**
 * What the Plan Agent asks while routing, when the preferences leave a real choice open.
 * Each option says which kind of preference it expresses, so the answer is saved as one.
 */
export const planQuestionObject = z.strictObject({
  id: z.uuid(),
  text: z.string().trim().min(1).max(120),
  /**
   * The workflow step that asked and is resumed with the answer: the route (1.2011) or the
   * transport question (1.2112), which takes no written answer. Older questions have none: the route.
   */
  step: z.enum(questionSteps).optional(),
  /**
   * The trip facts the run invites the traveller to add before it starts (1.2248): only the ones the
   * trip lacks. Such a question has no options: it is answered with the facts, or left.
   */
  facts: z.array(z.enum(tripFacts)).min(1).optional(),
  options: z.array(z.strictObject({
    label: z.string().trim().min(1).max(maxPreferenceLabelLength),
    kind: z.enum(preferenceKinds),
    /** Which way a pace option leans, saved with the answer (1.2017); older questions have none. */
    pace: z.enum(paceDirections).nullable().optional(),
    /** The city this option leaves out, when choosing it means a smaller trip. Older questions have none. */
    leaveOut: z.string().min(1).nullable().optional(),
  })).max(3),
});

/** A question as sent: two or three options, except the trip-facts invitation, which lists facts instead. */
export const planQuestionSchema = planQuestionObject.superRefine((question, context) => {
  const facts = question.step === "trip-facts";
  if (facts ? !question.facts || question.options.length > 0 : question.options.length < 2 || question.facts) {
    context.addIssue({ code: "custom", message: "A trip-facts question lists facts; any other has two or three options." });
  }
});
export type PlanQuestion = z.output<typeof planQuestionSchema>;

export const planRunEndings = ["succeeded", "failed", "interrupted"] as const;
export type PlanRunEnding = (typeof planRunEndings)[number];

/** Why a run failed, for the page to word; never a provider message. */
/**
 * Why a run ended without a plan. `daily_quota` and `paid_calls_paused` (step 2): Kimi was refused
 * mid-run because the day's money was spent or PAID_CALLS_ENABLED was turned off.
 */
export const planRunErrorCodes = ["planner_unavailable", "time_limit", "internal_error", "interrupted", "daily_quota", "paid_calls_paused"] as const;
export type PlanRunErrorCode = (typeof planRunErrorCodes)[number];

export const planProgressEventSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("stage.started"), stage: z.enum(planStages) }),
  z.strictObject({ type: z.literal("stage.activity"), stage: z.enum(planStages), activity: planActivitySchema }),
  /** The numbers shown on the collapsed ✓ line; which keys a stage has is fixed per stage. */
  z.strictObject({ type: z.literal("stage.finished"), stage: z.enum(planStages), ms: count, summary: z.record(z.string(), count) }),
  z.strictObject({
    type: z.literal("scope.ready"),
    mode: z.enum(["preview", "full"]),
    totalDays: z.number().int().positive().nullable(),
    cities: z.array(z.strictObject({ province: name, city: name })),
    deferred: z.array(name),
    pendingProvinces: z.array(name),
  }),
  z.strictObject({
    type: z.literal("city.researched"),
    province: name, city: name, status: cityStatus, cards: count, sourced: count, searches: count, ms: count,
    /** Cards from Meri's catalog (RAG step 2); absent on runs before it. `sourced` counts web quotes only. */
    catalog: count.optional(),
  }),
  z.strictObject({ type: z.literal("map.checked"), status: z.enum(["complete", "stopped"]), located: count, notLocated: count, lookups: count }),
  z.strictObject({ type: z.literal("route.ready"), route: planRouteSchema }),
  /** One day as soon as its city is drafted, with the cards its stops refer to. */
  z.strictObject({ type: z.literal("day.ready"), day: planDaySchema, spots: z.array(spotCardSchema) }),
  z.strictObject({ type: z.literal("day.photo"), day: z.number().int().positive(), image: placeImageSchema }),
  /** One day's outfit once the whole trip is dressed (1.2117). */
  z.strictObject({ type: z.literal("day.outfit"), outfit: dayOutfitSchema }),
  /** One city's stay once its hotels are found (1.2117 stays). */
  z.strictObject({ type: z.literal("stay.ready"), stay: cityStaySchema }),
  /** One city's dishes and restaurants (1.2117 food). */
  z.strictObject({ type: z.literal("food.ready"), food: cityFoodSchema }),
  /** The second round's verdict for one stop where it now is; sent again when a repair moves it. */
  z.strictObject({ type: z.literal("spot.checked"), check: stopCheckSchema }),
  /**
   * A step list the run follows (P1): Kimi's, or the workflow's fixed order when Kimi's failed twice
   * or the replans ran out; a replan says which checkpoint asked for it and what it was about.
   */
  z.strictObject({
    type: z.literal("planner.plan"),
    version: count,
    source: z.enum(["model", "fixed"]),
    reason: z.string().max(400),
    trigger: z.enum(["step_failed", "days_left_open", "still_closed"]).nullable(),
    about: z.array(name),
    phases: z.array(z.array(z.strictObject({ tool: z.enum(planTools), city: name.nullable() }))),
  }),
  /** The run is paused until the traveller answers; it is saved and survives a restart. */
  z.strictObject({ type: z.literal("run.waiting"), question: planQuestionSchema }),
  /** The traveller's choice, or null for "you decide"; the run goes on from the route. */
  z.strictObject({
    type: z.literal("question.answered"), questionId: z.uuid(), choice: z.string().min(1).nullable(),
    /** The trip facts the traveller filled in (1.2248); none when they left them. */
    facts: z.array(z.enum(tripFacts)).optional(),
  }),
  z.strictObject({
    type: z.literal("run.finished"),
    status: z.enum(planRunEndings),
    versionId: z.uuid().nullable(),
    errorCode: z.enum(planRunErrorCodes).nullable(),
    ms: count,
  }),
]);
export type PlanProgressEvent = z.output<typeof planProgressEventSchema>;

/** One event as stored and sent: its place in the run and the server time it happened. */
export const planProgressEnvelopeSchema = z.strictObject({
  runId: z.uuid(),
  seq: z.number().int().positive(),
  at: z.number().int().nonnegative(),
  event: planProgressEventSchema,
});
export type PlanProgressEnvelope = z.output<typeof planProgressEnvelopeSchema>;
