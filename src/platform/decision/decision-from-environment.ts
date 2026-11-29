import type { TypedDecision } from "@/domain/decision/typed-decision";
import { defaultTicketThresholds, type TicketThresholds } from "@/domain/plan/ticket-decision";
import { logger } from "@/platform/observability/logger";

import { createJevClient } from "./jev-client";

type Environment = Readonly<Record<string, string | undefined>>;

/** What picks tickets when Jev is on: the client and the thresholds its answers must meet. */
export type TicketDecider = { readonly client: TypedDecision; readonly thresholds: TicketThresholds };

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
 * DECISION_PROVIDER (2026-11-29): kimi (the default, as before), bocha-jev (Bocha's Jev with
 * BOCHA_API_KEY) or typesafe (TYPESAFE_API_KEY and JEV_BASE_URL). Null means Kimi picks; so does a
 * provider without its key, with a warning, so a missing key never stops a plan.
 */
export function ticketDeciderFrom(env: Environment = process.env): TicketDecider | null {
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
  return { client: createJevClient({ provider, baseUrl, apiKey, model }), thresholds: ticketThresholdsFrom(env) };
}
