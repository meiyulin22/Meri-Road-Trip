import assert from "node:assert/strict";
import test from "node:test";

import type { TripDraft } from "@/domain/trip-draft/trip-draft";
import { applyTripStatePatch, destinationText, initializeTripState, InvalidTripStateError,
  isDestinationOpenToRecommendations, validateTripState, validateTripStatePatch } from "./trip-state";

const draft: TripDraft = {
  name: { state: "missing" }, origin: { state: "known", value: "大连" },
  destinationEdit: { operation: "set", places: ["梅里雪山"], broadRegion: null },
  startDate: { state: "approximate", value: "十月底" }, endDate: { state: "missing" },
  duration: { state: "approximate", value: "大概一周" },
  transportPreference: { state: "known", value: "flexible" },
};
const yunnan = { state: "known", source: "user", areas: [
  { province: "云南省", places: [{ name: "迪庆藏族自治州", spots: ["梅里雪山"] }] },
] } as const;

test("initialization preserves ordinary fields but awaits explicit destination selection", () => {
  const before = structuredClone(draft);
  const state = initializeTripState(draft);
  assert.deepEqual(draft, before);
  assert.deepEqual(state.destination, { state: "missing" });
  assert.deepEqual(state.origin, { state: "known", value: "大连", source: "user" });
  assert.deepEqual(state.startDate, { state: "approximate", value: "十月底", source: "user" });
});

test("a confirmed destination generates a name and user names remain authoritative", () => {
  const state = initializeTripState(draft);
  const selected = applyTripStatePatch(state, { destination: yunnan });
  assert.deepEqual(selected.name, { state: "known", value: "迪庆藏族自治州之旅", source: "system" });
  const renamed = applyTripStatePatch(selected, { name: { state: "known", value: "我的旅行", source: "user" } });
  const later = applyTripStatePatch(renamed, { destination: { state: "known", source: "user", areas: [
    { province: "广东省", places: [{ name: "潮州市", spots: [] }] },
  ] } });
  assert.deepEqual(later.name, renamed.name);
});

test("the automatic name follows the cities; a name taken from the first message stays (C2, 2026-11-30)", () => {
  const twoCities = { state: "known", source: "user", areas: [
    { province: "云南省", places: [{ name: "迪庆藏族自治州", spots: ["梅里雪山"] }, { name: "丽江市", spots: [] }] },
  ] } as const;
  const automatic = applyTripStatePatch(applyTripStatePatch(initializeTripState(draft), { destination: yunnan }), { destination: twoCities });
  assert.notEqual(automatic.name.state === "known" && automatic.name.value, "迪庆藏族自治州之旅");
  assert.match(automatic.name.state === "known" ? automatic.name.value : "", /之旅$/u);
  // The model named the trip from the traveller's words: adding the cities keeps it.
  const named = initializeTripState({ ...draft, name: { state: "known", value: "云南6天摄影之旅" } });
  const first = applyTripStatePatch(named, { destination: yunnan });
  const second = applyTripStatePatch(first, { destination: twoCities });
  assert.deepEqual([first.name, second.name].map((name) => name.state === "known" && name.value), ["云南6天摄影之旅", "云南6天摄影之旅"]);
  // Replacing the place instead renames it: the old name would speak of a place no longer in the trip.
  const replaced = applyTripStatePatch(second, { destination: { state: "known", source: "user", areas: [
    { province: "广东省", places: [{ name: "潮州市", spots: [] }] },
  ] } });
  assert.match(replaced.name.state === "known" ? replaced.name.value : "", /潮州.*之旅$/u);
});

test("structured destination text derives from province, city and spot", () => {
  assert.equal(destinationText(yunnan), "云南省 迪庆藏族自治州（梅里雪山）");
  assert.equal(destinationText({ state: "missing" }), null);
  const roundTrip = JSON.parse(JSON.stringify(applyTripStatePatch(initializeTripState(draft),
    { destination: yunnan })));
  assert.deepEqual(validateTripState(roundTrip).destination, yunnan);
});

test("a plain external state PATCH cannot forge a destination", () => {
  assert.throws(() => validateTripStatePatch({ destination: yunnan }), InvalidTripStateError);
  assert.throws(() => validateTripStatePatch({}), InvalidTripStateError);
  assert.deepEqual(validateTripStatePatch({ duration: { state: "known", value: "五天", source: "user" } }),
    { duration: { state: "known", value: "五天", source: "user" } });
});

test("origin selection metadata remains validated independently", () => {
  const origin = { state: "known", value: "大连站", source: "user", selection: {
    provider: "amap", providerId: "tip-dalian", region: "辽宁省大连市",
    coordinates: { longitude: 121.63, latitude: 38.92, coordinateSystem: "GCJ-02" },
  } } as const;
  assert.deepEqual(validateTripStatePatch({ origin }).origin, origin);
  assert.throws(() => validateTripStatePatch({ origin: { ...origin, selection: {
    provider: "amap", coordinates: { longitude: 121, latitude: 100, coordinateSystem: "GCJ-02" },
  } } }), InvalidTripStateError);
});

test("an origin selection must be in its own provider's coordinate system", () => {
  const tianditu = { state: "known", value: "丽江古城", source: "user", selection: {
    provider: "tianditu", region: "云南省丽江市古城区",
    coordinates: { longitude: 100.23, latitude: 26.87, coordinateSystem: "CGCS2000" },
  } } as const;
  assert.deepEqual(validateTripStatePatch({ origin: tianditu }).origin, tianditu);
  // A Tianditu point labelled GCJ-02 (or an Amap one labelled CGCS2000) would be drawn hundreds of metres off.
  assert.throws(() => validateTripStatePatch({ origin: { ...tianditu, selection: {
    ...tianditu.selection, coordinates: { ...tianditu.selection.coordinates, coordinateSystem: "GCJ-02" },
  } } }), InvalidTripStateError);
  assert.throws(() => validateTripStatePatch({ origin: { ...tianditu, selection: {
    provider: "amap", coordinates: { longitude: 100.23, latitude: 26.87, coordinateSystem: "CGCS2000" },
  } } }), InvalidTripStateError);
  assert.throws(() => validateTripStatePatch({ origin: { ...tianditu, selection: { provider: "google" } } }),
    InvalidTripStateError);
});

test("recommendations remain open for empty provinces and close after a city or legacy preference", () => {
  assert.equal(isDestinationOpenToRecommendations({ state: "missing" }), true);
  assert.equal(isDestinationOpenToRecommendations({ state: "known", source: "user",
    areas: [{ province: "海南省", places: [] }] }), true);
  assert.equal(isDestinationOpenToRecommendations(yunnan), false);
  assert.equal(isDestinationOpenToRecommendations({ state: "known", source: "user", areas: [],
    legacyText: "旧目的地" }), false);
});

test("older free text is retained without assigning an unverified city", () => {
  const state = initializeTripState(draft);
  const old = validateTripState({ ...state, destination: { state:"known", source:"user", value:"梅里雪山", areas:[{province:"云南省",places:["梅里雪山"]}] } });
  assert.deepEqual(old.destination, { state: "known", source: "user", areas: [], legacyText: "梅里雪山" });
});

test("any patch that sets two of start, end and length fills in the third", () => {
  const state = initializeTripState(draft);
  const ranged = applyTripStatePatch(state, {
    startDate: { state: "known", value: "2026-10-01", source: "user" },
    endDate: { state: "known", value: "2026-10-07", source: "user" },
  });
  assert.deepEqual(ranged.duration, { state: "known", value: "7天", source: "system" });
  const longer = applyTripStatePatch(ranged, { duration: { state: "known", value: "9天", source: "user" } });
  assert.deepEqual(longer.endDate, { state: "known", value: "2026-10-09", source: "system" });
  assert.deepEqual(longer.startDate, ranged.startDate);
  // Patches that leave the dates alone never rewrite them.
  const renamed = applyTripStatePatch(longer, { name: { state: "known", value: "国庆", source: "user" } });
  assert.deepEqual([renamed.startDate, renamed.endDate, renamed.duration], [longer.startDate, longer.endDate, longer.duration]);
});

test("transport values saved before 2026-11-22 read as their successors; anything else is still refused", () => {
  const saved = (value: string) => ({
    name: { state: "missing" }, origin: { state: "missing" }, destination: { state: "missing" },
    startDate: { state: "missing" }, endDate: { state: "missing" }, duration: { state: "missing" },
    transportPreference: { state: "known", value, source: "user" },
  });
  assert.deepEqual(validateTripState(saved("public_transport")).transportPreference, { state: "known", value: "train", source: "user" });
  assert.deepEqual(validateTripState(saved("no_self_drive")).transportPreference, { state: "known", value: "flexible", source: "user" });
  assert.deepEqual(validateTripState(saved("flight")).transportPreference, { state: "known", value: "flight", source: "user" });
  assert.throws(() => validateTripState(saved("boat")));
  assert.deepEqual(validateTripStatePatch({ transportPreference: { state: "known", value: "public_transport", source: "user" } }).transportPreference,
    { state: "known", value: "train", source: "user" });
});
