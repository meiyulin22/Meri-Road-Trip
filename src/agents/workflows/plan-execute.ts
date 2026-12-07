import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";

import { cityConcurrency, maxCardsPerCity, minCandidatesPerCity, type ResearchTask, researchTasks } from "@/agents/planner/research-agent";
import { type PlannerCity, writeStepPlan } from "@/agents/planner/step-planner";
import type { PlanUsage } from "@/agents/planner/plan-route";
import { finishDraft, type PlanDraft } from "@/domain/plan/plan-draft";
import type { PlanProgressEvent, PlanStage } from "@/domain/plan/plan-progress";
import type { PlanRunUsage } from "@/domain/plan/plan-run";
import type { CityResearch } from "@/domain/plan/spot-card";
import {
  type Checkpoint,
  maxReplans,
  maxResearchMore,
  type PlanAction,
  type PlanContext,
  type PlanTool,
  type StepPlan,
} from "@/domain/plan/step-plan";
import { logger } from "@/platform/observability/logger";
import { serializeError } from "@/platform/observability/serialize-error";

import {
  addUsage,
  createPlanSteps,
  type DaysResult,
  type DriveResultState,
  type FoodOutput,
  holdMapStop,
  type MapResult,
  noUsage,
  type OutfitsOutput,
  type PlanGenerationDependencies,
  plannerUnavailable,
  type RouteResult,
  routeResumeSchema,
  runStart,
  runState,
  type RunState,
  stageSummary,
  type StaysOutput,
  type TransferOutput,
  type VerifyResultState,
} from "./plan-generation";

/**
 * Generate plan as Plan-and-Execute (P1, PLANNER_MODE=plan-execute): the same steps as the
 * workflow, in the order Kimi writes. Scope, research and the map check run as in the workflow;
 * then one step, plan-execute, asks Kimi for a step list (step-planner.ts), has code check it
 * (step-plan.ts), runs its phases with the tools in a phase at the same time, and at a checkpoint
 * (a step failed, days left open, a stop still closed) asks Kimi again, at most twice. Then the day
 * photos and the save, as in the workflow.
 *
 * Each tool is the workflow's own Mastra step, called with this step's context: the same code, the
 * same events and the same checks. A step that asks the traveller pauses this step instead; the
 * work done so far goes into the snapshot, and the answer resumes the step that asked.
 */

export const executeStepId = "plan-execute";

/** Everything done so far, in the snapshot while the run waits for an answer. */
type Work = {
  readonly map: MapResult;
  readonly route: RouteResult | null;
  readonly days: DaysResult | null;
  readonly transfer: TransferOutput | null;
  readonly verify: VerifyResultState | null;
  readonly drive: DriveResultState | null;
  readonly outfits: OutfitsOutput | null;
  readonly stays: StaysOutput | null;
  readonly food: FoodOutput | null;
  /** Every model call's tokens: the planner's and each tool's own. */
  readonly usage: PlanUsage;
  readonly done: readonly PlanTool[];
  /** Tools that failed once; a second failure gives up on them. */
  readonly failed: readonly PlanTool[];
  readonly researchedMore: readonly string[];
  readonly plan: StepPlan;
  readonly version: number;
  readonly phase: number;
  /** Actions of the current phase already run, by their index in it. */
  readonly phaseDone: readonly number[];
};

type Pause = { readonly action: number; readonly inner: unknown };
type ExecuteSuspend = { readonly work: Work; readonly pause: Pause };

/** A tool's run: what it changes in the work, or the pause of a step that asks. */
type ToolResult = { readonly change: (work: Work) => Work; readonly checkpoint?: Checkpoint } | { readonly pause: unknown };

type StepLike = { readonly id: string; readonly execute: (context: never) => Promise<unknown> };

/** A city whose research is thin: not complete, or too few cards to choose from. */
const isThin = (city: CityResearch) => city.status !== "ready" || city.spots.length < minCandidatesPerCity + 2;

const actionCount = (plan: StepPlan) => plan.phases.reduce((sum, phase) => sum + phase.length, 0);

export function createPlanExecuteWorkflow(deps: PlanGenerationDependencies) {
  const steps = createPlanSteps(deps);

  const executeStep = createStep({
    id: executeStepId,
    inputSchema: z.custom<MapResult>(),
    outputSchema: z.custom<DriveResultState>(),
    stateSchema: runState,
    suspendSchema: z.custom<ExecuteSuspend>(),
    resumeSchema: routeResumeSchema,
    execute: async (context) => {
      const { inputData, writer, suspend, suspendData, resumeData } = context;
      let state: RunState = context.state;
      const setState = async (next: RunState) => {
        state = next;
        await context.setState(next);
      };
      let chain = Promise.resolve();
      const emit = (event: PlanProgressEvent) => {
        chain = chain.then(() => writer.write(event));
      };
      const scope = state.scope;
      if (!scope) throw new Error("The plan scope was not loaded.");

      /** One of the workflow's steps, run here: its pause is caught instead of suspending this step. */
      async function call<T>(step: StepLike, input: unknown, resume?: { data: unknown; suspendData: unknown }) {
        let pause: { value: unknown } | null = null;
        const output = await step.execute({
          ...context, inputData: input, state, setState,
          suspend: async (payload: unknown) => { pause = { value: payload }; },
          suspendData: resume?.suspendData, resumeData: resume?.data,
        } as never);
        const paused = pause as { value: unknown } | null;
        return paused ? { pause: paused.value } : { output: output as T };
      }

      /** A stage on the page, started and finished here, with the workflow's own summary. */
      async function staged<T>(stage: PlanStage, summaryStep: string, run: () => Promise<T | { pause: unknown }>) {
        const startedAt = performance.now();
        emit({ type: "stage.started", stage });
        const result = await run();
        if (result && typeof result === "object" && "pause" in result) return result;
        const summary = stageSummary(summaryStep, result);
        if (summary) emit({ type: "stage.finished", stage, ms: Math.round(performance.now() - startedAt), summary: summary.summary });
        return result;
      }

      function context0(work: Work): PlanContext {
        return {
          done: new Set(work.done),
          thinCities: work.map.cities.filter((city) => isThin(city) && !work.researchedMore.includes(city.city)).map(({ city }) => city),
          researchMoreLeft: maxResearchMore - work.researchedMore.length,
          routed: work.route ? work.route.plan.route.cities.map(({ city }) => city) : null,
        };
      }

      async function writePlan(work: Work, checkpoint: Checkpoint | null): Promise<Work> {
        const version = checkpoint ? work.version + 1 : 0;
        const startedAt = performance.now();
        emit({ type: "stage.started", stage: "planner" });
        const cities: PlannerCity[] = work.map.cities.map((city) => ({
          city: city.city, status: city.status, cards: city.spots.length,
          requested: city.spots.filter(({ requested }) => requested).map(({ name }) => name),
          thin: isThin(city) && !work.researchedMore.includes(city.city),
        }));
        const written = await writeStepPlan({
          handoff: state.handoff, totalDays: scope?.totalDays ?? null, cities, context: context0(work), checkpoint,
          remaining: work.plan.phases.slice(work.phase),
        }, deps.planModel, (attempt) => emit({ type: "stage.activity", stage: "planner", activity: { kind: "step_planning", version, attempt } }));
        emit({
          type: "planner.plan", version, source: written.source, reason: written.source === "model" ? written.plan.reason : "",
          trigger: checkpoint?.kind ?? null,
          about: checkpoint ? (checkpoint.kind === "step_failed" ? [checkpoint.tool] : [...checkpoint.cities]) : [],
          phases: written.plan.phases.map((phase) => phase.map(({ tool, city }) => ({ tool, city }))),
        });
        emit({ type: "stage.finished", stage: "planner", ms: Math.round(performance.now() - startedAt),
          summary: { steps: actionCount(written.plan), replans: version, fixed: written.source === "fixed" ? 1 : 0 } });
        logger.info({ runId: state.runId, version, source: written.source, attempts: written.attempts, checkpoint: checkpoint?.kind ?? null },
          "Step plan written");
        return { ...work, plan: written.plan, version, phase: 0, phaseDone: [], usage: addUsage(work.usage, written.usage) };
      }

      /** The days as the later steps read them: the route with the latest cities and searches so far. */
      const daysInput = (work: Work): DaysResult => {
        if (!work.days) throw new Error("plan_days has not run.");
        return { ...work.days, cities: work.map.cities, usage: noUsage, priorSearches: work.verify?.verify.searches ?? 0 };
      };
      const driveInput = (work: Work): DriveResultState => {
        if (!work.drive) throw new Error("drive has not run.");
        return { ...work.drive, cities: work.map.cities, usage: noUsage };
      };

      async function researchMore(work: Work, city: string): Promise<ToolResult> {
        const known = work.map.cities.find((one) => one.city === city);
        if (!known) throw new Error(`${city} was not researched.`);
        const first = researchTasks(state.handoff).tasks;
        const task: ResearchTask = first.find((one) => one.city === city) ?? {
          province: known.province, city, requested: known.spots.filter(({ requested }) => requested).map(({ name }) => name),
          areas: [], target: first[0]?.target ?? minCandidatesPerCity,
        };
        // A larger search than the first time; the map stays stopped if it stopped.
        const release = holdMapStop(state.runId, work.map.status === "stopped");
        try {
          const researched = await staged("research", "research-city", async () => {
            const { output } = await call<CityResearch>(steps.researchCityStep, { ...task, target: Math.min(maxCardsPerCity, task.target + 4) }) as { output: CityResearch };
            return [...work.map.cities.filter((one) => one.city !== city), output];
          }) as CityResearch[];
          const again = researched.at(-1) as CityResearch;
          const better = again.spots.length > known.spots.length || (known.status !== "ready" && again.status === "ready");
          // The city kept carries both researches' searches and tokens, which the save adds up from the cities.
          const kept: CityResearch = {
            ...(better ? again : known),
            searchCalls: known.searchCalls + again.searchCalls,
            usage: addUsage(known.usage ?? noUsage, again.usage ?? noUsage),
          };
          return {
            change: (current) => ({
              ...current,
              researchedMore: [...current.researchedMore, city],
              map: {
                ...current.map,
                lookups: current.map.lookups + (again.mapLookups ?? 0),
                cities: current.map.cities.map((one) => (one.city === city ? kept : one)),
              },
            }),
          };
        } finally {
          release();
        }
      }

      async function planDays(work: Work, city: string | null): Promise<ToolResult> {
        const route = work.route;
        if (!route) throw new Error("plan_route has not run.");
        if (city === null || !work.days) {
          const result = await staged("days", "plan-days", async () => (await call<DaysResult>(steps.daysStep, { ...route, cities: work.map.cities, usage: noUsage }) as { output: DaysResult }).output);
          const days = result as DaysResult;
          return { change: (current) => ({ ...current, days, usage: addUsage(current.usage, days.usage) }), checkpoint: openDays(days.draft, work) };
        }
        // Redraw one city: its days drafted again with its latest cards, the others kept as they are.
        const frames = route.plan.frames.filter((frame) => frame.city === city);
        const one: RouteResult = {
          ...route, cities: work.map.cities, usage: noUsage,
          plan: { ...route.plan, frames, route: { ...route.plan.route, cities: route.plan.route.cities.filter((routed) => routed.city === city) } },
        };
        const current = work.days;
        const merged = await staged("days", "plan-days", async () => {
          const { output } = await call<DaysResult>(steps.daysStep, one) as { output: DaysResult };
          const days = [...current.draft.days.filter((day) => day.city !== city), ...output.draft.days].sort((left, right) => left.day - right.day);
          const routedCards = work.map.cities
            .filter((researched) => route.plan.route.cities.some((routed) => routed.city === researched.city))
            .flatMap(({ spots }) => spots);
          const draft: PlanDraft = finishDraft({ mode: current.draft.mode, totalDays: current.draft.totalDays, frames: route.plan.frames, route: route.plan.route }, routedCards, days);
          return { ...current, cities: work.map.cities, draft, usage: output.usage } satisfies DaysResult;
        }) as DaysResult;
        return {
          change: (latest) => ({
            ...latest, days: merged, usage: addUsage(latest.usage, merged.usage),
            // The check and everything after it read the days, so they run again.
            done: latest.done.filter((tool) => !["verify", "drive", "outfits", "stays", "food"].includes(tool)),
          }),
          checkpoint: openDays(merged.draft, work),
        };
      }

      /** Days left without a stop, or a named spot not scheduled: Kimi may research or redraw. */
      function openDays(draft: PlanDraft, work: Work): Checkpoint | undefined {
        const empty = draft.conflicts.flatMap((conflict) => (conflict.kind === "not_enough_candidates" ? [conflict.day] : []));
        const unscheduled = draft.conflicts.flatMap((conflict) => (conflict.kind === "requested_unscheduled" ? [conflict.spotId] : []));
        if (empty.length === 0 && unscheduled.length === 0) return undefined;
        const cards = new Map(work.map.cities.flatMap(({ spots }) => spots).map((card) => [card.id, card]));
        const cities = [...new Set([
          ...draft.days.filter(({ day }) => empty.includes(day)).map(({ city }) => city),
          ...unscheduled.flatMap((id) => cards.get(id)?.city ?? []),
        ])];
        return { kind: "days_left_open", cities, emptyDays: empty.length, unscheduled: unscheduled.flatMap((id) => cards.get(id)?.name ?? []) };
      }

      async function verify(work: Work): Promise<ToolResult> {
        const result = await staged("verify", "verify-repair", async () => {
          const facts = await call<VerifyResultState>(steps.verifyFactsStep, daysInput(work)) as { output: VerifyResultState };
          let loop: VerifyResultState = { ...facts.output, transfers: [], transferLookups: 0 };
          let usage = loop.usage;
          // The workflow's repair loop, until nothing is closed or the rounds run out.
          for (;;) {
            const { output } = await call<VerifyResultState>(steps.verifyRepairStep, { ...loop, usage: noUsage }) as { output: VerifyResultState };
            usage = addUsage(usage, output.usage);
            loop = output;
            if (loop.verify.done) break;
          }
          return { ...loop, usage };
        }) as VerifyResultState;
        const closed = result.draft.conflicts.filter(({ kind }) => kind === "closed_on_day");
        const cards = new Map(result.cities.flatMap(({ spots }) => spots).map((card) => [card.id, card]));
        return {
          change: (current) => ({ ...current, verify: result, map: { ...current.map, cities: result.cities }, usage: addUsage(current.usage, result.usage) }),
          checkpoint: closed.length > 0
            ? { kind: "still_closed", stops: closed.length, cities: [...new Set(closed.flatMap((conflict) => ("spotId" in conflict ? cards.get(conflict.spotId)?.city ?? [] : [])))] }
            : undefined,
        };
      }

      async function run(work: Work, action: PlanAction, resume?: { data: unknown; suspendData: unknown }): Promise<ToolResult> {
        switch (action.tool) {
          case "research_more":
            return researchMore(work, action.city ?? "");
          case "plan_route": {
            const result = await staged("route", "plan-route", async () => {
              const called = await call<RouteResult>(steps.routeStep, work.map, resume);
              return "pause" in called ? called : called.output;
            });
            if ("pause" in (result as object)) return { pause: (result as { pause: unknown }).pause };
            const route = result as RouteResult;
            return { change: (current) => ({ ...current, route, usage: addUsage(current.usage, route.usage) }) };
          }
          case "plan_days":
            return planDays(work, action.city);
          case "transport": {
            const route = work.route;
            if (!route) throw new Error("plan_route has not run.");
            // The legs need only the route's days; the draft is not read.
            const result = await staged("transfers", "transfer-legs", async () => {
              const called = await call<TransferOutput>(steps.transferStep, { ...route, draft: work.days?.draft }, resume);
              return "pause" in called ? called : called.output;
            });
            if ("pause" in (result as object)) return { pause: (result as { pause: unknown }).pause };
            const transfer = result as TransferOutput;
            return { change: (current) => ({ ...current, transfer, usage: addUsage(current.usage, transfer.usage) }) };
          }
          case "verify":
            return verify(work);
          case "drive": {
            if (!work.verify) throw new Error("verify has not run.");
            const input: VerifyResultState = {
              ...work.verify, cities: work.map.cities, usage: noUsage,
              transfers: work.transfer?.transfers ?? [], transferLookups: work.transfer?.transferLookups ?? 0,
            };
            const drive = await staged("drive", "drive-legs", async () => (await call<DriveResultState>(steps.driveStep, input) as { output: DriveResultState }).output) as DriveResultState;
            return { change: (current) => ({ ...current, drive }) };
          }
          case "outfits": {
            const outfits = await staged("outfit", "day-outfits", async () => (await call<OutfitsOutput>(steps.outfitsStep, driveInput(work)) as { output: OutfitsOutput }).output) as OutfitsOutput;
            return { change: (current) => ({ ...current, outfits, map: { ...current.map, cities: outfits.cities }, usage: addUsage(current.usage, outfits.usage) }) };
          }
          case "stays": {
            const stays = await staged("stays", "plan-stays", async () => (await call<StaysOutput>(steps.staysStep, driveInput(work)) as { output: StaysOutput }).output) as StaysOutput;
            return { change: (current) => ({ ...current, stays, usage: addUsage(current.usage, stays.usage) }) };
          }
          case "food": {
            const food = await staged("food", "plan-food", async () => (await call<FoodOutput>(steps.foodStep, driveInput(work)) as { output: FoodOutput }).output) as FoodOutput;
            return { change: (current) => ({ ...current, food, usage: addUsage(current.usage, food.usage) }) };
          }
        }
      }

      /** A tool that failed twice gives up with an empty result, so the plan still saves; the route and days cannot. */
      function giveUp(work: Work, tool: PlanTool): Work {
        switch (tool) {
          case "plan_route":
          case "plan_days":
            throw new Error(`${tool} failed twice.`);
          case "verify": {
            const days = daysInput(work);
            return { ...work, verify: { ...days, transfers: [], transferLookups: 0, verify: { round: 0, done: true, moved: [], dropped: [], searches: days.priorSearches ?? 0, checked: [] } } };
          }
          case "drive": {
            const verified = work.verify as VerifyResultState;
            return { ...work, drive: { ...verified, draft: { ...verified.draft, legs: [] }, driveLookups: 0 } };
          }
          case "transport":
            return { ...work, transfer: { transfers: [], transferLookups: 0, usage: noUsage } };
          case "outfits":
            return { ...work, outfits: { outfits: [], cities: work.map.cities, dates: [], usage: noUsage } };
          case "stays":
            return { ...work, stays: { stays: [], usage: noUsage } };
          case "food":
            return { ...work, food: { food: [], usage: noUsage } };
          case "research_more":
            return work;
        }
      }

      let work: Work;
      let resumed: { action: number; data: unknown; suspendData: unknown } | null = null;
      if (resumeData && suspendData) {
        work = suspendData.work;
        resumed = { action: suspendData.pause.action, data: resumeData, suspendData: suspendData.pause.inner };
      } else {
        work = {
          map: inputData, route: null, days: null, transfer: null, verify: null, drive: null, outfits: null, stays: null, food: null,
          usage: noUsage, done: [], failed: [], researchedMore: [], plan: { phases: [], reason: "" }, version: 0, phase: 0, phaseDone: [],
        };
        work = await writePlan(work, null);
      }

      while (work.phase < work.plan.phases.length) {
        const phase = work.plan.phases[work.phase];
        const before = work;
        const pending = phase.map((action, index) => ({ action, index })).filter(({ index }) => !before.phaseDone.includes(index));
        // The tools of one phase at the same time; a step that asks waits for the others to finish.
        const results = await Promise.all(pending.map(async ({ action, index }) => {
          try {
            const resume = resumed && resumed.action === index ? { data: resumed.data, suspendData: resumed.suspendData } : undefined;
            return { action, index, result: await run(before, action, resume) };
          } catch (error) {
            if (error instanceof Error && error.message === plannerUnavailable) throw error;
            logger.warn({ runId: state.runId, tool: action.tool, error: serializeError(error) }, "Plan step failed");
            return { action, index, error };
          }
        }));
        resumed = null;
        let checkpoint: Checkpoint | undefined;
        let pause: Pause | null = null;
        let retry = false;
        for (const outcome of results) {
          if ("error" in outcome) {
            const tool = outcome.action.tool;
            if (work.failed.includes(tool)) {
              // The second failure: give up on it, so the plan still saves (not the route or the days).
              work = { ...giveUp(work, tool), done: [...work.done, tool], phaseDone: [...work.phaseDone, outcome.index] };
            } else if (work.version < maxReplans) {
              // The first: Kimi decides how to go on, and its list runs the tool again.
              work = { ...work, failed: [...work.failed, tool], phaseDone: [...work.phaseDone, outcome.index] };
              checkpoint ??= { kind: "step_failed", tool };
            } else {
              // No replan left: once more in place, before anything that needs it.
              work = { ...work, failed: [...work.failed, tool] };
              retry = true;
            }
            continue;
          }
          if ("pause" in outcome.result) {
            pause = { action: outcome.index, inner: outcome.result.pause };
            continue;
          }
          work = outcome.result.change(work);
          work = {
            ...work,
            done: work.done.includes(outcome.action.tool) ? work.done : [...work.done, outcome.action.tool],
            phaseDone: [...work.phaseDone, outcome.index],
          };
          checkpoint ??= outcome.result.checkpoint;
        }
        if (pause) {
          await chain;
          return suspend({ work, pause });
        }
        if (retry) continue;
        work = { ...work, phase: work.phase + 1, phaseDone: [] };
        if (checkpoint && work.version < maxReplans) {
          work = await writePlan(work, checkpoint);
        } else if (checkpoint) {
          logger.info({ runId: state.runId, checkpoint: checkpoint.kind }, "Checkpoint after the last replan; the plan goes on as written");
        }
      }

      await chain;
      const drive = work.drive;
      if (!drive) throw new Error("The plan ran without its days.");
      return {
        ...drive,
        cities: work.map.cities,
        lookups: work.map.lookups,
        transfers: work.transfer?.transfers ?? [],
        transferLookups: work.transfer?.transferLookups ?? 0,
        verify: (work.verify as VerifyResultState).verify,
        draft: {
          ...drive.draft,
          transfers: work.transfer?.transfers ?? [],
          ...(work.outfits && work.outfits.outfits.length > 0 ? { outfits: work.outfits.outfits } : {}),
          ...(work.stays && work.stays.stays.length > 0 ? { stays: work.stays.stays } : {}),
          ...(work.food && work.food.food.length > 0 ? { food: work.food.food } : {}),
        },
        usage: work.usage,
      };
    },
  });

  return createWorkflow({
    id: "plan-execute",
    inputSchema: runStart,
    outputSchema: z.object({ versionId: z.string(), version: z.number(), usage: z.custom<PlanRunUsage>() }),
    stateSchema: runState,
  })
    .then(steps.tripFactsStep)
    .then(steps.loadScope)
    .foreach(steps.researchCityStep, { concurrency: cityConcurrency })
    .then(steps.mapCheck)
    .then(executeStep)
    .then(steps.photosStep)
    .then(steps.saveStep)
    .commit();
}

export type PlanExecuteWorkflow = ReturnType<typeof createPlanExecuteWorkflow>;
