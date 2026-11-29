import { Mastra } from "@mastra/core";
import { InMemoryStore, MastraCompositeStore } from "@mastra/core/storage";
import { WorkflowsPG } from "@mastra/pg";

import { findPlaceImage } from "@/capabilities/destination/place-images";
import { createDecidingModelFromEnvironment, createMoonshotChatModelFromEnvironment } from "@/platform/llm/moonshot-chat-model";
import { createPlacePhotoProvider } from "@/platform/map-providers";
import { createPlanSearchFromEnvironment, type PlanSearch } from "@/platform/search/plan-search";
import { createTiandituClient } from "@/platform/tianditu/tianditu-fetch";
import { TiandituLocationProvider } from "@/platform/tianditu/tianditu-location-provider";
import { driveLegKey, sharedDriveLegMemory } from "@/platform/tianditu/drive-leg-memory";
import { sharedSpotLocationMemory } from "@/platform/tianditu/spot-location-memory";
import { createTiandituDrive } from "@/platform/tianditu/tianditu-drive";
import { sharedCityPointMemory } from "@/platform/tianditu/city-point-memory";
import { createTiandituCityPoint } from "@/platform/tianditu/tianditu-city-point";
import { create12306Rail, type TrainSearch } from "@/platform/rail/rail-12306";
import { sharedRailBudget } from "@/platform/rail/rail-budget";
import { railEnabled, railProvider, railTools } from "@/platform/rail/rail-mcp";
import { createVariflightRail } from "@/platform/rail/rail-variflight";
import { withFallbackForecast } from "@/platform/weather/fallback-forecast";
import { createMetNorwayForecast } from "@/platform/weather/met-norway";
import { createOpenMeteoForecast } from "@/platform/weather/open-meteo";
import { createKimiSearchProFromEnvironment, type KimiSearchPro } from "@/platform/search/kimi-search-pro";
import { createRollingGoHotels, hotelEnabled, rollinggoTools, sharedHotelBudget, type RollingGoHotels } from "@/platform/hotel/rollinggo";
import type { WeatherForecast } from "@/platform/weather/weather-forecast";
import {
  type DishDecider, dishDeciderFrom, jevClientFrom, type SpotDecider, spotDeciderFrom, type StayDecider, stayDeciderFrom,
  type TicketDecider, ticketDeciderFrom,
} from "@/platform/decision/decision-from-environment";
import { createVariflightHubs, createVariflightSearch, flightEnabled, type FlightSearch, sharedFlightBudget, variflightTools, variflightTrainTools } from "@/platform/flight/variflight";

import { rankCityPreferencesFromEnvironment, readCityCatalogFromEnvironment } from "@/platform/catalog/catalog-source";
import { researchCity } from "./planner/research-agent";
import { verifySpots } from "./planner/verify-spots";
import { scoutAgent } from "./scout-agent";
import { createPlanGenerationWorkflow, type PlanGenerationDependencies } from "./workflows/plan-generation";
import { createPlanExecuteWorkflow } from "./workflows/plan-execute";

// Mastra reports feature usage to its makers' PostHog unless this is set. Meri sends
// nothing anywhere it was not asked to, so it is off unless someone turns it on.
process.env.MASTRA_TELEMETRY_DISABLED ??= "1";

let map: TiandituLocationProvider | null = null;
let drive: ReturnType<typeof createTiandituDrive> | null = null;
let weather: WeatherForecast | null = null;
let hotels: RollingGoHotels | null = null;
let foodSearch: KimiSearchPro | null = null;
let cityPoint: ReturnType<typeof createTiandituCityPoint> | null = null;
let rail: ReturnType<typeof create12306Rail> | null = null;
let variflightRail: ReturnType<typeof createVariflightRail> | null = null;
let flights: ReturnType<typeof createVariflightSearch> | null = null;
let flightHubs: ReturnType<typeof createVariflightHubs> | null = null;
/** Read once per server process, like the other providers: a change in .env.local takes effect on restart. */
let deciders: { tickets: TicketDecider | null; stays: StayDecider | null; spots: SpotDecider | null; dishes: DishDecider | null } | null = null;
function jevDeciders() {
  if (!deciders) {
    const client = jevClientFrom();
    deciders = {
      tickets: ticketDeciderFrom(process.env, client), stays: stayDeciderFrom(process.env, client),
      spots: spotDeciderFrom(process.env, client), dishes: dishDeciderFrom(process.env, client),
    };
  }
  return deciders;
}
let planSearch: PlanSearch | null = null;
let photos: ReturnType<typeof createPlacePhotoProvider> | null = null;

/**
 * Generate plan's real providers, each built on first use so importing needs no keys.
 * The verify script passes its own research and its own place to save versions.
 */
export function planGenerationDependencies(
  overrides: Partial<PlanGenerationDependencies> = {},
): PlanGenerationDependencies {
  const jev = jevDeciders();
  return {
    // Bocha first, Kimi when Bocha fails or its day is spent; Kimi again when the agent wants a second look (1.2113 step 1).
    researchCity: (task, handoff, onProgress) => researchCity(task, handoff, {
      search: (query, signal) => (planSearch ??= createPlanSearchFromEnvironment()).search(query, signal),
      deepSearch: (query, signal) => (planSearch ??= createPlanSearchFromEnvironment()).deep(query, signal),
      model: createMoonshotChatModelFromEnvironment,
      // Meri's catalog first when CATALOG_ENABLED=true (RAG step 2); off, research only searches.
      catalog: readCityCatalogFromEnvironment,
      catalogRankings: rankCityPreferencesFromEnvironment,
    }, onProgress),
    // Routing and choosing days reason harder on K3 (2026-11-22); other steps keep LLM_REASONING_EFFORT.
    planModel: {
      model: createMoonshotChatModelFromEnvironment, decidingModel: createDecidingModelFromEnvironment,
      // Jev picks the hotel a stay only with DECISION_PROVIDER on and stays in JEV_STEPS; Kimi otherwise and as its fallback (J1).
      // …scores the candidates before the days are arranged (J2), and checks the catalog's dishes against the diet (J3).
      ...(jev.stays || jev.spots || jev.dishes ? { jev: {
        ...(jev.stays ? { stays: jev.stays } : {}), ...(jev.spots ? { spots: jev.spots } : {}), ...(jev.dishes ? { dishes: jev.dishes } : {}),
      } } : {}),
    },
    verifySpots: (cards, options, onProgress) => verifySpots(cards, options, {
      search: (query, signal) => (planSearch ??= createPlanSearchFromEnvironment()).search(query, signal),
      deepSearch: (query, signal) => (planSearch ??= createPlanSearchFromEnvironment()).deep(query, signal),
      model: createMoonshotChatModelFromEnvironment,
    }, onProgress),
    map: {
      // One lookup a spot; the first failure stops the check, rate limits included, with no retry.
      search: (name, areas) => {
        map ??= new TiandituLocationProvider(createTiandituClient(fetch, { retryRateLimit: false }));
        return map.searchByKeyword(name, areas);
      },
      memory: sharedSpotLocationMemory,
    },
    drive: {
      // One lookup a leg; the first failure stops the rest, rate limits included, with no retry.
      drive: (from, to, mode) => (drive ??= createTiandituDrive(createTiandituClient(fetch, { retryRateLimit: false })))(from, to, mode),
      memory: sharedDriveLegMemory,
      key: driveLegKey,
    },
    transfers: {
      // A centre a place and a drive a leg; the first failure stops the rest, with no retry.
      cityPoint: (name) => (cityPoint ??= createTiandituCityPoint(createTiandituClient(fetch, { retryRateLimit: false })))(name),
      cityMemory: sharedCityPointMemory,
      drive: {
        drive: (from, to, mode) => (drive ??= createTiandituDrive(createTiandituClient(fetch, { retryRateLimit: false })))(from, to, mode),
        memory: sharedDriveLegMemory,
        key: driveLegKey,
      },
    },
    // Open-Meteo: free, no key; one request a city, capped by OPEN_METEO_MAX_CALLS_PER_DAY (1.2117). When it
    // gives nothing, MET Norway: free, no key, a request a point, capped by MET_NORWAY_MAX_CALLS_PER_DAY (2026-11-21).
    weather: (points, range) => (weather ??= withFallbackForecast(createOpenMeteoForecast(), createMetNorwayForecast(),
      { primary: "Open-Meteo", fallback: "MET Norway" }))(points, range),
    // Kimi search_pro with ten results a search, at the price of one, counted in its daily cap (1.2117 food).
    catalog: readCityCatalogFromEnvironment,
    foodSearch: (query, signal) => (foodSearch ??= createKimiSearchProFromEnvironment({ limit: 10 })).search(query, signal),
    // RollingGo only when HOTEL_PROVIDER=rollinggo and a key are set; query only, never booking (1.2117 stays).
    ...(hotelEnabled() ? {
      hotels: {
        search: (search) => (hotels ??= createRollingGoHotels({ enabled: hotelEnabled, tools: rollinggoTools, budget: sharedHotelBudget })).search(search),
        detail: (hotelId) => (hotels ??= createRollingGoHotels({ enabled: hotelEnabled, tools: rollinggoTools, budget: sharedHotelBudget })).detail(hotelId),
      },
    } : {}),
    // A search switched off is left out, so the transport agent is not run for it and the card says so (1.2113 step 1).
    transport: {
      // Trains from VariFlight by default (¥0.25 a search, its money budget); 12306 with RAIL_PROVIDER=12306
      // for development, its server started on the first search; none with RAIL_PROVIDER=off (2026-11-22).
      ...(railProvider() === "12306" ? {
        searchTrains: (search: TrainSearch) => (rail ??= create12306Rail({ enabled: railEnabled, tools: railTools, budget: sharedRailBudget, now: () => new Date() }))(search),
      } : railProvider() === "variflight" ? {
        searchTrains: (search: TrainSearch) => (variflightRail ??= createVariflightRail({
          enabled: () => railProvider() === "variflight", tools: variflightTrainTools, budget: sharedFlightBudget, now: () => new Date(),
        }))(search),
      } : {}),
      // VariFlight only when FLIGHT_PROVIDER=variflight and a key are set; each fare search costs ¥0.25.
      ...(flightEnabled() ? {
        searchFlights: (search: FlightSearch) => (flights ??= createVariflightSearch({
          enabled: flightEnabled, tools: variflightTools, budget: sharedFlightBudget, now: () => new Date(),
        }))(search),
        // VariFlight's own change cities (¥0.25), only when the agent's hub for a change of plane did not join (1.2113).
        flightHubs: (search: FlightSearch) => (flightHubs ??= createVariflightHubs({
          enabled: flightEnabled, tools: variflightTools, budget: sharedFlightBudget, now: () => new Date(),
        }))(search),
      } : {}),
      model: createMoonshotChatModelFromEnvironment,
      // Jev picks the tickets only with DECISION_PROVIDER=bocha-jev or typesafe; Kimi otherwise and as its fallback (2026-11-29).
      ...(jev.tickets ? { tickets: jev.tickets } : {}),
    },
    // The local catalog and photos already downloaded: no remote photo service is asked.
    findImage: (subject) => findPlaceImage(subject, photos ??= createPlacePhotoProvider()),
    saveVersion: async (version) => {
      const { planRunRepository } = await import("@/capabilities/planning/plan-run-repository-instance");
      return planRunRepository.createVersion(version);
    },
    now: () => new Date(),
    ...overrides,
  };
}

const dependencies = planGenerationDependencies();
const planGeneration = createPlanGenerationWorkflow(dependencies);
/** The same steps in the order Kimi writes (P1), for runs started with PLANNER_MODE=plan-execute. */
const planExecute = createPlanExecuteWorkflow(dependencies);

/**
 * Where Mastra keeps its state. Only workflow snapshots go to Postgres, in a `mastra`
 * schema beside Meri's tables: one table, mastra_workflow_snapshot, that @mastra/pg creates
 * and maintains itself on first use (not a Drizzle migration). A run waiting for an answer
 * therefore survives a restart. Every other Mastra domain stays in memory, unused. Without
 * DATABASE_URL (a script, a test) everything stays in memory.
 */
function mastraStorage() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) return new InMemoryStore();
  return new MastraCompositeStore({
    id: "meri-storage",
    default: new InMemoryStore(),
    domains: { workflows: new WorkflowsPG({ connectionString, schemaName: "mastra" }) },
  });
}

/**
 * Every agent and workflow Meri runs, registered once. Meri keeps its own run records and
 * events in its tables; a run that was working when the server stopped is marked
 * interrupted, while one waiting for an answer resumes from its snapshot.
 */
export const mastra = new Mastra({
  agents: { scout: scoutAgent },
  workflows: { planGeneration, planExecute },
  storage: mastraStorage(),
});
