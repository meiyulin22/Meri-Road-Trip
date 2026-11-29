import assert from "node:assert/strict";
import test from "node:test";

import type { TripState } from "@/domain/trip-state/trip-state";

import { asksForPreferences, missingTripFields } from "./missing-fields-model";
import { usedPreferencePrompt } from "./preference-prompts-model";

const empty: TripState = {
  name: { state: "known", value: "上海苏州之旅", source: "system" },
  origin: { state: "known", value: "大连", source: "user" },
  destination: { state: "known", source: "user", areas: [{ province: "上海市", places: [{ name: "上海市", spots: [] }] }] },
  startDate: { state: "missing" },
  endDate: { state: "missing" },
  duration: { state: "missing" },
  transportPreference: { state: "missing" },
};

test("the buttons under a reply ask only for what TripState still lacks", () => {
  assert.deepEqual(missingTripFields(empty), ["dates", "transport"]);
  // A length alone, or a vague start, still leaves the dates to fill in.
  assert.deepEqual(missingTripFields({ ...empty, duration: { state: "known", value: "3天", source: "user" } }), ["dates", "transport"]);
  assert.deepEqual(missingTripFields({ ...empty, startDate: { state: "approximate", value: "月底", source: "user" },
    duration: { state: "known", value: "3天", source: "user" } }), ["dates", "transport"]);
  const dated: TripState = { ...empty, startDate: { state: "known", value: "2026-11-24", source: "user" },
    duration: { state: "known", value: "3天", source: "user" } };
  assert.deepEqual(missingTripFields(dated), ["transport"]);
  assert.deepEqual(missingTripFields({ ...dated, transportPreference: { state: "known", value: "train", source: "user" } }), []);
});

test("preference prompts come once the destination and dates are settled, while nothing is remembered (U1)", () => {
  const dated: TripState = { ...empty, startDate: { state: "known", value: "2026-11-24", source: "user" },
    duration: { state: "known", value: "3天", source: "user" } };
  assert.equal(asksForPreferences(dated, 0), true);
  // Not before the list has loaded, not once one is remembered, not without dates or a destination.
  assert.equal(asksForPreferences(dated, null), false);
  assert.equal(asksForPreferences(dated, 1), false);
  assert.equal(asksForPreferences(empty, 0), false);
  assert.equal(asksForPreferences({ ...dated, destination: { state: "missing" } }, 0), false);
});

test("a sentence started from a prompt and sent stops the prompts coming back", () => {
  assert.equal(usedPreferencePrompt(["去上海三天", "我有忌口：不吃辣"]), true);
  assert.equal(usedPreferencePrompt(["I don't eat pork"]), true);
  assert.equal(usedPreferencePrompt(["去上海三天"]), false);
});
