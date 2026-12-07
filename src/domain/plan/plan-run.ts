import { z } from "zod";

import { maxPreferenceQuoteLength, type PlanPreference } from "@/domain/plan/trip-preference";
import type { TripState } from "@/domain/trip-state/trip-state";

import { readyPlanSchema, type ReadyPlan } from "./plan-draft-response";
import { tripFactsAnswerSchema } from "./trip-facts";
import type { PlanHandoff } from "./plan-handoff";
import { planRunErrorCodes, type PlanRunErrorCode } from "./plan-progress";

/** `suspended`: waiting for the traveller's answer, with the workflow's snapshot in Postgres. */
export const planRunStatuses = ["running", "suspended", "succeeded", "failed", "interrupted"] as const;
export type PlanRunStatus = (typeof planRunStatuses)[number];

/**
 * Which planner a run uses (P1, PLANNER_MODE): the fixed workflow, or Kimi's step list. Kept on the
 * run, so a run waiting for an answer resumes on the workflow it started with, and the evaluation can
 * compare the two.
 */
export const plannerModes = ["workflow", "plan-execute"] as const;
export type PlannerMode = (typeof plannerModes)[number];

/** PLANNER_MODE as written in .env.local, or null when it is unset or not a mode. */
export function plannerModeOf(raw: string | undefined): PlannerMode | null {
  const value = raw?.trim().toLowerCase();
  return (plannerModes as readonly string[]).includes(value ?? "") ? value as PlannerMode : null;
}

/** What one run spent, for the run record and evaluation: model tokens of every stage, research included (1.2014). */
export type PlanRunUsage = {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly searches: number;
  readonly mapLookups: number;
};

/** One Generate plan run: the handoff it was given and how it ended. */
export type PlanRun = {
  readonly id: string;
  readonly tripId: string;
  readonly status: PlanRunStatus;
  readonly handoff: PlanHandoff;
  /** A digest of the handoff, so a second request for the same handoff joins this run or reads its plan. */
  readonly handoffKey: string;
  readonly errorCode: PlanRunErrorCode | null;
  readonly usage: PlanRunUsage | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly durationMs: number | null;
  readonly plannerMode: PlannerMode;
};

export type PlanRunFinish = Pick<PlanRun, "errorCode" | "usage" | "durationMs"> & {
  readonly status: Exclude<PlanRunStatus, "running" | "suspended">;
  readonly finishedAt: string;
};

/**
 * A saved plan, numbered per trip. It keeps the TripState and preferences it was built
 * from: a plan never writes TripState, and a later change to the trip makes it stale.
 */
export type PlanVersion = {
  readonly id: string;
  readonly tripId: string;
  readonly runId: string;
  readonly version: number;
  readonly tripState: TripState;
  readonly preferences: readonly PlanPreference[];
  readonly plan: ReadyPlan;
  readonly createdAt: string;
};

/** The facts a saved plan was made from that the traveller can change later, in the order the page lists them. */
export const planFactFields = ["origin", "destination", "startDate", "endDate", "duration", "transportPreference", "preferences"] as const;
export type PlanFactField = (typeof planFactFields)[number];

/** What POST plan-runs answers: the saved plan for this handoff, the run making it, or why there is none. */
export const planRunStartResponseSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("ready"), runId: z.uuid(), versionId: z.uuid(), plan: readyPlanSchema }),
  z.strictObject({ status: z.literal("running"), runId: z.uuid() }),
  z.strictObject({ status: z.literal("unsupported"), reason: z.literal("no_city") }),
  // No run was started (step 2): the site's runs for today are used up, or paid calls are switched off.
  // Since 2026-11-22 it carries the trip's last saved plan, if any, and what changed since it was made.
  z.strictObject({
    status: z.literal("limited"),
    reason: z.enum(["daily_runs", "daily_quota", "paid_calls_paused", "guest_runs", "address_runs"]),
    previous: z.strictObject({
      versionId: z.uuid(),
      createdAt: z.iso.datetime(),
      changed: z.array(z.enum(planFactFields)),
      plan: readyPlanSchema,
    }).nullable().optional(),
  }),
  // No run was started (2026-12-07): this address already started one today; solve the captcha first.
  z.strictObject({ status: z.literal("captcha_required"), failed: z.boolean() }),
]);
export type PlanRunStartResponse = z.output<typeof planRunStartResponseSchema>;

/**
 * What the plan page sends to answer a run's question: an option's label, null for "you decide",
 * or, since 1.2018, the traveller's own words written in the question's box.
 */
export const planAnswerSchema = z.union([
  // The trip facts filled in before the run starts (1.2248); leaving them all is `choice: null`.
  z.strictObject({ questionId: z.uuid(), facts: tripFactsAnswerSchema }),
  z.strictObject({ questionId: z.uuid(), choice: z.string().trim().min(1).max(40).nullable() }),
  z.strictObject({ questionId: z.uuid(), text: z.string().trim().min(1).max(maxPreferenceQuoteLength) }),
]);
export type PlanAnswer = z.output<typeof planAnswerSchema>;

/** What GET plan answers: the newest saved plan, whether the trip changed since, and the newest run. */
export const latestPlanResponseSchema = z.strictObject({
  version: z.strictObject({
    id: z.uuid(),
    version: z.number().int().positive(),
    runId: z.uuid(),
    createdAt: z.iso.datetime(),
    stale: z.boolean(),
    plan: readyPlanSchema,
  }).nullable(),
  run: z.strictObject({
    id: z.uuid(),
    status: z.enum(planRunStatuses),
    errorCode: z.enum(planRunErrorCodes).nullable(),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime().nullable(),
  }).nullable(),
});
export type LatestPlanResponse = z.output<typeof latestPlanResponseSchema>;
