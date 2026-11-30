import assert from "node:assert/strict";
import test from "node:test";

import type { DecisionAnswer } from "@/domain/decision/typed-decision";

import { choiceId, defaultTicketThresholds, keepTrainId, readTicketAnswers, ticketCandidates, type TicketLeg, ticketRequest } from "./ticket-decision";
import type { FlightOption, TrainOption } from "./transfer-legs";

const train = (code: string, departs: string, arrives: string, minutes: number, price: number | null = 520): TrainOption => ({
  code, from: "成都", to: "丽江", departs, arrives, arriveDayOffset: 0, durationMinutes: minutes,
  seats: [{ name: "二等座", price, left: "有" }],
});
const flight = (flightNo: string, departs: string, arrives: string, minutes: number, price: number): FlightOption => ({
  flightNo, fromAirport: "TFU", toAirport: "LJG", departs, arrives, arriveDayOffset: 0, durationMinutes: minutes,
  cabin: "经济舱", price, seatsLeft: null, charges: null, stopCity: null, codeshare: false,
});

const leg = (overrides: Partial<TicketLeg> = {}): TicketLeg => ({
  at: 0, kind: "outbound", from: "成都", to: "丽江", date: "2026-12-14", preferredDepartureHours: "00:00-24:00", driveMinutes: 900,
  boundTo: null, askable: false,
  trains: [train("D123", "07:12", "14:05", 413)],
  flights: [flight("MU5800", "09:40", "11:05", 85, 880), flight("CA1234", "21:30", "23:00", 90, 610)],
  airRail: [],
  ...overrides,
});

const choose = (choice: string, confidence: number): DecisionAnswer => ({ type: "choice", choice, probabilities: { [choice]: confidence }, confidence });

test("candidates carry the facts code computed: the difference to the quickest and the cheapest", () => {
  const candidates = ticketCandidates(leg(), "zh");
  assert.deepEqual(candidates.map(({ id }) => id), ["t1", "f1", "f2"]);
  assert.equal(candidates[0].facts.minutesMoreThanQuickest, 413 - 85);
  assert.equal(candidates[1].facts.yuanMoreThanCheapest, 880 - 520);
  assert.equal(candidates[2].facts.yuanMoreThanCheapest, 610 - 520);
  // Only a change of city says whether it arrives by 16:00.
  assert.equal("arrivesBy16" in candidates[0].facts, false);
});

test("a bound leg lists only the traveller's kind when it was found; a drive only between cities", () => {
  assert.deepEqual(ticketCandidates(leg({ boundTo: "train" }), "zh").map(({ id }) => id), ["t1"]);
  assert.deepEqual(ticketCandidates(leg({ boundTo: "flight" }), "zh").map(({ id }) => id), ["f1", "f2"]);
  // Bound to the train but none found: the flights stay, as code's own fallback would take them.
  assert.deepEqual(ticketCandidates(leg({ boundTo: "train", trains: [] }), "zh").map(({ id }) => id), ["f1", "f2"]);
  // An askable leg is not bound: both kinds are compared.
  assert.deepEqual(ticketCandidates(leg({ boundTo: "train", askable: true }), "zh").map(({ id }) => id), ["t1", "f1", "f2"]);
  const between = ticketCandidates(leg({ kind: "between", driveMinutes: 170, flights: [] }), "zh");
  assert.deepEqual(between.map(({ id }) => id), ["t1", "drive"]);
  assert.equal(between[0].facts.arrivesBy16, true);
});

test("a leg with one candidate asks nothing; an askable leg asks whether the preferences keep the train", () => {
  const request = ticketRequest([leg({ boundTo: "train" }), leg({ at: 1, askable: true, boundTo: "train" })], ["喜欢坐火车"], "zh", false);
  assert.deepEqual(Object.keys(request.questions), [choiceId(1), keepTrainId(1)]);
  assert.equal(request.questions[keepTrainId(1)].type, "noul");
  // When no preference mentions trains or flying, code asks anyway, so Jev is not asked.
  assert.deepEqual(Object.keys(ticketRequest([leg({ askable: true, boundTo: "train" })], [], "zh", true).questions), [choiceId(0)]);
});

test("a confident pick becomes the pick, with a reason written from its own fields", () => {
  const legs = [leg()];
  const request = ticketRequest(legs, [], "zh", false);
  const read = readTicketAnswers(legs, request, new Map([[choiceId(0), choose("f1", 0.91)]]), defaultTicketThresholds, false);
  assert.deepEqual(read, {
    ok: true,
    lowestConfidence: 0.91,
    picks: [{ leg: 0, mode: "flight", trainCode: null, flightNo: "MU5800", airRailCode: null, reason: "MU5800 09:40 起飞，11:05 到，1 小时 25 分，¥880", askTraveller: null }],
  });
});

test("Jev unsure or wrong is a fallback, never a pick", () => {
  const legs = [leg()];
  const request = ticketRequest(legs, [], "zh", false);
  assert.deepEqual(readTicketAnswers(legs, request, new Map([[choiceId(0), choose("f1", 0.6)]]), defaultTicketThresholds, false),
    { ok: false, reason: "low_confidence", leg: 0 });
  assert.deepEqual(readTicketAnswers(legs, request, new Map([[choiceId(0), choose("x9", 0.99)]]), defaultTicketThresholds, false),
    { ok: false, reason: "invalid_answer", leg: 0 });
  assert.deepEqual(readTicketAnswers(legs, request, new Map(), defaultTicketThresholds, false), { ok: false, reason: "invalid_answer", leg: 0 });
});

test("keep the train: sure yes is no question, sure no is a question, in between goes to Kimi", () => {
  const legs = [leg({ askable: true, boundTo: "train" })];
  const request = ticketRequest(legs, ["想坐卧铺"], "zh", false);
  const read = (noul: number) => readTicketAnswers(legs, request,
    new Map<string, DecisionAnswer>([[choiceId(0), choose("t1", 0.9)], [keepTrainId(0), { type: "noul", noul }]]), defaultTicketThresholds, false);
  const ask = (decision: ReturnType<typeof read>) => (decision.ok ? decision.picks[0].askTraveller : decision.reason);
  assert.equal(ask(read(0.9)), false);
  assert.equal(ask(read(0.1)), true);
  assert.equal(ask(read(0.5)), "ask_uncertain");
  // Code's must-ask rule needs no answer and always asks.
  const forced = readTicketAnswers(legs, ticketRequest(legs, [], "zh", true), new Map([[choiceId(0), choose("t1", 0.9)]]), defaultTicketThresholds, true);
  assert.equal(forced.ok && forced.picks[0].askTraveller, true);
});

test("the English reason uses English words", () => {
  const [candidate] = ticketCandidates(leg({ flights: [] }), "en");
  assert.equal(candidate.reason, "D123 leaves 07:12, arrives 14:05, 6 h 53 min, from ¥520");
});
