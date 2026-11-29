import assert from "node:assert/strict";
import test from "node:test";

import type { DecisionAnswer } from "@/domain/decision/typed-decision";

import { readStayAnswers, stayReason, stayRequest } from "./stay-decision";
import type { HotelOption } from "./stays";

const hotel = (id: number, amount: number | null, distanceM: number | null, star: number | null = 4, currency = "CNY"): HotelOption => ({
  id, name: `酒店${id}`, brand: null, address: "丽江", point: { longitude: 100.2, latitude: 26.8 }, star, distanceM,
  pricePerNight: amount === null ? null : { amount, currency }, image: null, tags: ["近古城"], amenities: ["电梯"],
});
const stay = (city: string, hotels: HotelOption[]) => ({ city, near: "丽江古城", nights: 2, hotels });
const choose = (choice: string, confidence: number): DecisionAnswer => ({ type: "choice", choice, probabilities: { [choice]: confidence }, confidence });

test("each stay with two or more hotels is one choice; facts carry the difference to the cheapest and the nearest", () => {
  const request = stayRequest([stay("丽江市", [hotel(1, 300, 800), hotel(2, 480, 200)]), stay("大理白族自治州", [hotel(3, 200, 100)])],
    [{ kind: "budget", quote: "每晚 500 以内" }]);
  assert.deepEqual(Object.keys(request.questions), ["stay0"]);
  const criteria = request.questions.stay0.criteria as Record<string, Record<string, unknown>>;
  assert.deepEqual(Object.keys(criteria), ["h1", "h2"]);
  assert.equal(criteria.h2.moreThanCheapest, 180);
  assert.equal(criteria.h1.metresMoreThanNearest, 600);
  assert.deepEqual(request.state.preferences, [{ kind: "budget", quote: "每晚 500 以内" }]);
});

test("rates in another currency are not compared with yuan", () => {
  const request = stayRequest([stay("香港", [hotel(1, 300, 800), hotel(2, 900, 200, 4, "HKD")])], []);
  const criteria = request.questions.stay0.criteria as Record<string, Record<string, unknown>>;
  assert.equal(criteria.h1.moreThanCheapest, 0);
  assert.equal("moreThanCheapest" in criteria.h2, false);
});

test("a confident answer is the city's pick with code's reason; unsure or unknown goes back to Kimi", () => {
  const request = stayRequest([stay("丽江市", [hotel(1, 300, 800), hotel(2, 480, 200)])], []);
  const sure = readStayAnswers(request, new Map([["stay0", choose("h2", 0.7)]]), 0.5, "zh");
  assert.deepEqual(sure, { ok: true, lowestConfidence: 0.7, picks: new Map([["丽江市", { hotelId: 2, reason: "按你的住宿偏好挑的：4 星，每晚约 ¥480，离丽江古城约 200 米" }]]) });
  assert.deepEqual(readStayAnswers(request, new Map([["stay0", choose("h2", 0.3)]]), 0.5, "zh"), { ok: false, reason: "low_confidence", city: "丽江市" });
  assert.deepEqual(readStayAnswers(request, new Map([["stay0", choose("h9", 0.9)]]), 0.5, "zh"), { ok: false, reason: "invalid_answer", city: "丽江市" });
  assert.deepEqual(readStayAnswers(request, new Map(), 0.5, "zh"), { ok: false, reason: "invalid_answer", city: "丽江市" });
});

test("the reason says only what the hotel has: no star, rate or distance, no word about it", () => {
  assert.equal(stayReason(hotel(1, null, 1_500, null), "丽江古城", "zh"), "按你的住宿偏好挑的：离丽江古城约 1.5 公里");
  assert.equal(stayReason(hotel(1, 900, null, 5, "HKD"), "尖沙咀", "en"), "Picked for your lodging preferences: 5-star, about HKD 900 a night");
});
