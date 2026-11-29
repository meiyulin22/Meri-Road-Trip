import assert from "node:assert/strict";
import test from "node:test";

import { defaultTicketThresholds } from "@/domain/plan/ticket-decision";

import { defaultStayMinConfidence, dishDeciderFrom, jevStepsFrom, spotDeciderFrom, stayDeciderFrom, ticketDeciderFrom, ticketThresholdsFrom } from "./decision-from-environment";

test("Kimi decides unless DECISION_PROVIDER names Jev and its key is set", () => {
  assert.equal(ticketDeciderFrom({}), null);
  assert.equal(ticketDeciderFrom({ DECISION_PROVIDER: "kimi", BOCHA_API_KEY: "k" }), null);
  assert.equal(ticketDeciderFrom({ DECISION_PROVIDER: "something-else", BOCHA_API_KEY: "k" }), null);
  assert.equal(ticketDeciderFrom({ DECISION_PROVIDER: "bocha-jev" }), null);
  // TypeSafe has no default address: without JEV_BASE_URL Kimi decides.
  assert.equal(ticketDeciderFrom({ DECISION_PROVIDER: "typesafe", TYPESAFE_API_KEY: "k" }), null);
});

test("Bocha's Jev uses the Bocha key and its own model; TypeSafe its key, address and jev-latest", () => {
  const bocha = ticketDeciderFrom({ DECISION_PROVIDER: " Bocha-Jev ", BOCHA_API_KEY: "k" });
  assert.equal(bocha?.client.provider, "bocha-jev");
  assert.equal(bocha?.client.model, "bocha-jev-v1");
  assert.deepEqual(bocha?.thresholds, defaultTicketThresholds);
  const typesafe = ticketDeciderFrom({ DECISION_PROVIDER: "typesafe", TYPESAFE_API_KEY: "k", JEV_BASE_URL: "https://jev.example" });
  assert.equal(typesafe?.client.provider, "typesafe");
  assert.equal(typesafe?.client.model, "jev-latest");
  assert.equal(ticketDeciderFrom({ DECISION_PROVIDER: "bocha-jev", BOCHA_API_KEY: "k", JEV_MODEL: "jev-latest" })?.client.model, "jev-latest");
});

test("thresholds come from .env.local, and a value that is not a probability keeps the default", () => {
  assert.deepEqual(ticketThresholdsFrom({ JEV_PICK_MIN_CONFIDENCE: "0.8", JEV_KEEP_TRAIN_BAND: "0.3, 0.7" }), { minPickConfidence: 0.8, keepTrainBand: [0.3, 0.7] });
  assert.deepEqual(ticketThresholdsFrom({ JEV_PICK_MIN_CONFIDENCE: "1.5", JEV_KEEP_TRAIN_BAND: "0.7,0.3" }), defaultTicketThresholds);
  assert.deepEqual(ticketThresholdsFrom({ JEV_KEEP_TRAIN_BAND: "half" }), defaultTicketThresholds);
});

test("JEV_STEPS turns Jev on step by step; unset means every step", () => {
  const on = { DECISION_PROVIDER: "bocha-jev", BOCHA_API_KEY: "k" };
  assert.deepEqual([...jevStepsFrom({})], ["tickets", "stays", "spots", "dishes"]);
  assert.deepEqual([...jevStepsFrom({ JEV_STEPS: " Stays , dishes, nonsense" })], ["stays", "dishes"]);
  assert.equal(ticketDeciderFrom({ ...on, JEV_STEPS: "stays" }), null);
  assert.equal(stayDeciderFrom({ ...on, JEV_STEPS: "tickets" }), null);
  assert.equal(stayDeciderFrom({ ...on })?.minPickConfidence, defaultStayMinConfidence);
  assert.equal(stayDeciderFrom({ ...on, JEV_STAY_MIN_CONFIDENCE: "0.6" })?.minPickConfidence, 0.6);
  // Kimi everywhere when Jev is off, whatever JEV_STEPS says.
  assert.equal(stayDeciderFrom({ JEV_STEPS: "stays" }), null);
});

test("spot scores follow JEV_STEPS too", () => {
  const on = { DECISION_PROVIDER: "bocha-jev", BOCHA_API_KEY: "k" };
  assert.equal(spotDeciderFrom(on)?.client.provider, "bocha-jev");
  assert.equal(spotDeciderFrom({ ...on, JEV_STEPS: "tickets,stays" }), null);
});

test("the dish check follows JEV_STEPS and has its own threshold", () => {
  const on = { DECISION_PROVIDER: "bocha-jev", BOCHA_API_KEY: "k" };
  assert.equal(dishDeciderFrom(on)?.conflictMin, 0.5);
  assert.equal(dishDeciderFrom({ ...on, JEV_DISH_CONFLICT_MIN: "0.7" })?.conflictMin, 0.7);
  assert.equal(dishDeciderFrom({ ...on, JEV_STEPS: "tickets" }), null);
});
