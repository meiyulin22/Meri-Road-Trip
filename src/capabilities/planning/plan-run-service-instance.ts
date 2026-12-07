import { plannerModeOf } from "@/domain/plan/plan-run";
import { siteCaptcha } from "@/platform/http/captcha";
import { kimiRefusalNow } from "@/platform/llm/kimi-spend";
import { logger } from "@/platform/observability/logger";
import { providerLimits } from "@/platform/provider-limits";

import { planRunRepository } from "./plan-run-repository-instance";
import { tripPreferenceRepository } from "./trip-preference-repository-instance";
import { labelAnswer } from "./extract-plan-preferences";
import { PlanRunService } from "./plan-run-service";

export const planRunService = new PlanRunService({
  repository: planRunRepository,
  preferences: tripPreferenceRepository,
  labelAnswer: (text, question, cities) => labelAnswer(text, question, cities, crypto.randomUUID()),
  // Imported on first run, so a route that only reads plans never loads the agents.
  workflow: async (mode) => {
    const { mastra } = await import("@/agents");
    return { workflow: mode === "plan-execute" ? mastra.getWorkflow("planExecute") : mastra.getWorkflow("planGeneration") };
  },
  // PLANNER_MODE (P1): workflow (the default) or plan-execute, read for each new run.
  plannerMode: () => {
    const raw = process.env.PLANNER_MODE;
    const mode = plannerModeOf(raw);
    if (!mode && raw?.trim()) logger.warn({ variable: "PLANNER_MODE" }, "PLANNER_MODE is not workflow or plan-execute; the workflow runs");
    return mode ?? "workflow";
  },
  // PLAN_RUNS_PER_DAY, KIMI_MAX_YUAN_PER_DAY and PAID_CALLS_ENABLED (step 2).
  // PLAN_RUNS_PER_GUEST_PER_DAY and PLAN_RUNS_PER_IP_PER_DAY (step 3).
  // A trip's first run invites missing dates, starting point and way of travelling (1.2248).
  inviteTripFacts: true,
  limits: {
    runsPerDay: providerLimits.planRunsPerDay,
    kimiRefusal: () => kimiRefusalNow(),
    runsPerGuest: providerLimits.planRunsPerGuestPerDay,
    guestRuns: (guestId, since) => planRunRepository.countOwnerRunsStartedSince(guestId, since),
    runsPerAddress: providerLimits.planRunsPerIpPerDay,
    // ALTCHA_HMAC_KEY: an address's second new run of a Beijing day needs a solved captcha.
    ...(siteCaptcha() ? { captcha: siteCaptcha()! } : {}),
  },
});
