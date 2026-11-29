import assert from "node:assert/strict";
import test from "node:test";

import type { PlanProgressEnvelope } from "@/domain/plan/plan-progress";
import type { PlanVersion } from "@/domain/plan/plan-run";
import type { TripState } from "@/domain/trip-state/trip-state";
import { InMemorySampleTripRepository } from "@/platform/persistence/in-memory/in-memory-sample-trip-repository";

import { loadSampleCards, loadSampleTrip } from "./sample-trips";

const yunnan = "3d17d2c7-fd9b-4748-b751-3a76a9a920be";
const xibei = "6c0f0c1e-2c51-4f0b-9a0e-3d7f2d1c9b11";
const tripState: TripState = {
  name: { state: "known", value: "云南三城", source: "user" },
  origin: { state: "known", value: "上海", source: "user" },
  destination: { state: "known", source: "user", areas: [{ province: "云南省", places: [{ name: "大理白族自治州", spots: [] }, { name: "丽江市", spots: [] }] }] },
  duration: { state: "known", value: "6天", source: "user" },
  startDate: { state: "known", value: "2026-12-08", source: "user" },
  endDate: { state: "known", value: "2026-12-13", source: "user" },
  transportPreference: { state: "missing" },
};
const version: PlanVersion = {
  tripId: yunnan, id: "version-1", runId: "run-1", version: 1, tripState, preferences: [], createdAt: "2026-11-30T08:00:00.000Z",
  plan: {
    status: "ready", spots: [], cities: [], pendingProvinces: [], mapCheck: "complete",
    dayPhotos: [{ day: 1, image: { url: "/media/place-photos/erhai.jpg", caption: "洱海" } }],
    draft: { mode: "full", totalDays: 6, route: { source: "agent", cities: [], omitted: [] }, conflicts: [], unverified: [], days: [] },
  },
};
const event: PlanProgressEnvelope = { runId: "run-1", seq: 1, at: 1, event: { type: "stage.started", stage: "scope" } };

function deps() {
  const samples = new InMemorySampleTripRepository();
  const asked: string[] = [];
  return {
    samples, asked,
    deps: {
      samples,
      plans: {
        // The north-west sample has no plan yet.
        findLatestVersion: async (tripId: string) => (tripId === yunnan ? version : null),
        listEvents: async (runId: string) => { asked.push(runId); return [event]; },
      },
    },
  };
}

test("the home page lists the samples with a plan, in order, titled by the plan's trip and covered by its first photo", async () => {
  const { samples, deps: dependencies } = deps();
  await samples.save({ slug: "xibei", tripId: xibei, position: 1 });
  await samples.save({ slug: "yunnan", tripId: yunnan, position: 2 });
  const cards = await loadSampleCards(dependencies);
  assert.deepEqual(cards.map(({ slug, name, startDate, cover }) => [slug, name, startDate, cover?.caption]), [["yunnan", "云南三城", "2026-12-08", "洱海"]]);
});

test("a sample page reads the plan and its run's events; an unknown or malformed address finds nothing", async () => {
  const { samples, asked, deps: dependencies } = deps();
  await samples.save({ slug: "yunnan", tripId: yunnan, position: 1 });
  const page = await loadSampleTrip("yunnan", dependencies);
  assert.equal(page?.version.id, "version-1");
  assert.deepEqual(page?.events, [event]);
  assert.deepEqual(asked, ["run-1"]);
  assert.equal(await loadSampleTrip("hainan", dependencies), null);
  assert.equal(await loadSampleTrip("../trips", dependencies), null);
});
