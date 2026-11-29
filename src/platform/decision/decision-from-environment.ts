import { type JevStep, jevSteps, type TypedDecision } from "@/domain/decision/typed-decision";
import { defaultDishConflictMin } from "@/domain/plan/dish-filter";
import { defaultTicketThresholds, type TicketThresholds } from "@/domain/plan/ticket-decision";
import { logger } from "@/platform/observability/logger";

import { createJevClient } from "./jev-client";

type Environment = Readonly<Record<string, string | undefined>>;

/** What picks tickets when Jev is on: the client and the thresholds its answers must meet. */
export type TicketDecider = { readonly client: TypedDecision; readonly thresholds: TicketThresholds };

/** What picks a hotel a stay when Jev is on (J1). */
export type StayDecider = { readonly client: TypedDecision; readonly minPickConfidence: number };

/** What scores the candidates before the days are arranged (J2); scores only rank, so there is no threshold. */
export type SpotDecider = { readonly client: TypedDecision };

/** What checks the catalog's dishes against the traveller's diet (J3): a clash this likely leaves a dish out. */
export type DishDecider = { readonly client: TypedDecision; readonly conflictMin: number };

/**
 * Hotels spread the probability over more candidates than tickets do, so their starting threshold
 * is lower; the evaluation sets both (2026-11-29).
 */
export const defaultStayMinConfidence = 0.5;

const bochaJevBaseUrl = "https://jev.bocha.cn";

/** A probability strictly between 0 and 1, or the default with a warning. */
function probability(env: Environment, name: string, fallback: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (Number.isFinite(value) && value > 0 && value < 1) return value;
  logger.warn({ variable: name }, `${name} is not a number between 0 and 1; using the default`);
  return fallback;
}

/** JEV_PICK_MIN_CONFIDENCE and JEV_KEEP_TRAIN_BAND ("0.35,0.65"); defaults until the evaluation sets them. */
export function ticketThresholdsFrom(env: Environment): TicketThresholds {
  const minPickConfidence = probability(env, "JEV_PICK_MIN_CONFIDENCE", defaultTicketThresholds.minPickConfidence);
  const raw = env.JEV_KEEP_TRAIN_BAND?.trim();
  if (!raw) return { minPickConfidence, keepTrainBand: defaultTicketThresholds.keepTrainBand };
  const [low, high] = raw.split(",").map((part) => Number(part.trim()));
  if (Number.isFinite(low) && Number.isFinite(high) && low > 0 && low <= high && high < 1) {
    return { minPickConfidence, keepTrainBand: [low, high] };
  }
  logger.warn({ variable: "JEV_KEEP_TRAIN_BAND" }, "JEV_KEEP_TRAIN_BAND is not two probabilities low,high; using the default");
  return { minPickConfidence, keepTrainBand: defaultTicketThresholds.keepTrainBand };
}

/**
 * JEV_STEPS: which steps Jev decides when it is on, comma-separated (tickets, stays, spots, dishes);
 * unset means all of them. A step left out is decided by Kimi as before.
 */
export function jevStepsFrom(env: Environment): ReadonlySet<JevStep> {
  const raw = env.JEV_STEPS?.trim();
  if (!raw) return new Set(jevSteps);
  const named = raw.split(",").map((part) => part.trim().toLowerCase()).filter(Boolean);
  const known = named.filter((step): step is JevStep => (jevSteps as readonly string[]).includes(step));
  if (known.length !== named.length) logger.warn({ variable: "JEV_STEPS" }, `JEV_STEPS names steps other than ${jevSteps.join(", ")}; those are ignored`);
  return new Set(known);
}

/**
 * DECISION_PROVIDER (2026-11-29): kimi (the default, as before), bocha-jev (Bocha's Jev with
 * BOCHA_API_KEY) or typesafe (TYPESAFE_API_KEY and JEV_BASE_URL). Null means Kimi decides; so does a
 * provider without its key, with a warning, so a missing key never stops a plan.
 */
export function jevClientFrom(env: Environment = process.env): TypedDecision | null {
  const provider = env.DECISION_PROVIDER?.trim().toLowerCase() || "kimi";
  if (provider === "kimi") return null;
  if (provider !== "bocha-jev" && provider !== "typesafe") {
    logger.warn({ variable: "DECISION_PROVIDER", value: provider }, "DECISION_PROVIDER is not kimi, bocha-jev or typesafe; Kimi decides");
    return null;
  }
  const apiKey = (provider === "bocha-jev" ? env.BOCHA_API_KEY : env.TYPESAFE_API_KEY)?.trim();
  const baseUrl = env.JEV_BASE_URL?.trim() || (provider === "bocha-jev" ? bochaJevBaseUrl : "");
  if (!apiKey || !baseUrl) {
    logger.warn({ provider }, `DECISION_PROVIDER=${provider} needs its key${provider === "typesafe" ? " and JEV_BASE_URL" : ""}; Kimi decides`);
    return null;
  }
  const model = env.JEV_MODEL?.trim() || (provider === "bocha-jev" ? "bocha-jev-v1" : "jev-latest");
  return createJevClient({ provider, baseUrl, apiKey, model });
}

/** The ticket pick's decider, or null when Jev is off or JEV_STEPS leaves tickets out. */
export function ticketDeciderFrom(env: Environment = process.env, client: TypedDecision | null = jevClientFrom(env)): TicketDecider | null {
  if (!client || !jevStepsFrom(env).has("tickets")) return null;
  return { client, thresholds: ticketThresholdsFrom(env) };
}

/** The spot scores' decider, or null when Jev is off or JEV_STEPS leaves spots out. */
export function spotDeciderFrom(env: Environment = process.env, client: TypedDecision | null = jevClientFrom(env)): SpotDecider | null {
  if (!client || !jevStepsFrom(env).has("spots")) return null;
  return { client };
}

/** The dish check's decider (JEV_DISH_CONFLICT_MIN, default 0.5), or null when Jev is off for dishes. */
export function dishDeciderFrom(env: Environment = process.env, client: TypedDecision | null = jevClientFrom(env)): DishDecider | null {
  if (!client || !jevStepsFrom(env).has("dishes")) return null;
  return { client, conflictMin: probability(env, "JEV_DISH_CONFLICT_MIN", defaultDishConflictMin) };
}

/** The hotel pick's decider (JEV_STAY_MIN_CONFIDENCE, default 0.5), or null when Jev is off for stays. */
export function stayDeciderFrom(env: Environment = process.env, client: TypedDecision | null = jevClientFrom(env)): StayDecider | null {
  if (!client || !jevStepsFrom(env).has("stays")) return null;
  return { client, minPickConfidence: probability(env, "JEV_STAY_MIN_CONFIDENCE", defaultStayMinConfidence) };
}
